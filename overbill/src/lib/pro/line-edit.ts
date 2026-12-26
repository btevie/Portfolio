/**
 * Inline fixes to the lines of a bill: split one row into several, merge several into one, or correct a misread field. Every figure is
 * integer minor units; nothing is rounded except a unit price worked out from a total, and the line total the person stated always
 * wins. After each change the discrepancy proof is recomputed, so the effect on the bill's totals is visible before it is saved.
 */
import { fromMinor, mulMinor, toMinor, currencyDigits } from "../engine/minor";
import { totalProof, type TotalProof } from "../engine/total-proof";
import type { Invoice, InvoiceLineItem, ISODate } from "../types";

const ZERO = BigInt(0);
const DEC = /^\d+(\.\d+)?$/;
const MAX_LINES = 500;
export type LineEditResult = { ok: true; invoice: Invoice } | { ok: false; error: string };
export interface SplitPart { description: string; quantity?: string; unitPrice?: string; total?: string; kind?: InvoiceLineItem["kind"]; taxRate?: string }
export interface LinePatch { description?: string; quantity?: string; unitPrice?: string; total?: string; taxRate?: string; kind?: InvoiceLineItem["kind"] }

const fail = (error: string): LineEditResult => ({ ok: false, error });
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
const dec = (s: string | undefined) => s !== undefined && DEC.test(s.trim());

/** A unit price from a total and a quantity, to two more decimals than the currency has, so qty × price lands back on the total. */
function unitFrom(total: bigint, quantity: string, cur: string): string {
  const q = toQty(quantity), digits = currencyDigits(cur);
  if (q.n === ZERO) return fromMinor(total, cur);
  const num = total * BigInt(100) * BigInt(10) ** BigInt(q.places);
  const units = (num * BigInt(2) + q.n) / (q.n * BigInt(2)); // in 10^-(digits+2)
  let out = fromScaled(units, digits + 2, false);
  while (out.includes(".") && out.split(".")[1].length > digits && out.endsWith("0")) out = out.slice(0, -1);
  return out;
}
function toQty(q: string): { n: bigint; places: number } {
  const [i, f = ""] = q.trim().split(".");
  return { n: BigInt(`${i}${f}`), places: f.length };
}
const sameDec = (a: string, b: string) => { const x = toQty(a), y = toQty(b), p = Math.max(x.places, y.places); return x.n * BigInt(10) ** BigInt(p - x.places) === y.n * BigInt(10) ** BigInt(p - y.places); };

const note = (inv: Invoice, key: string, from: string, to: string, at: ISODate): Invoice => ({ ...inv, edits: { ...inv.edits, [key.slice(0, 190)]: { from: from.slice(0, 290), to: to.slice(0, 290), at } } });
const dropLineEdits = (edits: Invoice["edits"], ids: string[]) => {
  if (!edits) return edits;
  const out = Object.fromEntries(Object.entries(edits).filter(([k]) => !ids.some((id) => k.startsWith(`line:${id}:`))));
  return Object.keys(out).length ? out : undefined;
};
const withLines = (inv: Invoice, lineItems: InvoiceLineItem[]): Invoice => { const { edits: _e, ...rest } = inv; void _e; return { ...rest, lineItems }; };

/** Split one row into several. The parts must add up to the original line's total exactly, or leave the last part to take the rest. */
export function splitLine(inv: Invoice, lineId: string, parts: SplitPart[], at: ISODate, mkId: (base: string, n: number) => string = (b, n) => `${b}.${n + 1}`, opts: { lastTakesRest?: boolean } = {}): LineEditResult {
  const idx = inv.lineItems.findIndex((l) => l.id === lineId);
  if (idx < 0) return fail("That line no longer exists.");
  if (parts.length < 2) return fail("Split a line into at least two parts.");
  if (inv.lineItems.length - 1 + parts.length > MAX_LINES) return fail("That would make too many lines.");
  const orig = inv.lineItems[idx], cur = inv.currency;
  const origTotal = toMinor(orig.total, cur);
  const totals: bigint[] = [];
  for (const [n, p] of parts.entries()) {
    if (!clean(p.description)) return fail(`Part ${n + 1} needs a description.`);
    const last = n === parts.length - 1;
    if (p.total !== undefined && p.total.trim() !== "") {
      if (!dec(p.total)) return fail(`Part ${n + 1}: enter the total as an amount, zero or more.`);
      totals.push(toMinor(p.total, cur));
    } else if (dec(p.quantity) && dec(p.unitPrice)) totals.push(mulMinor(p.quantity!, p.unitPrice!, cur));
    else if (last && opts.lastTakesRest) totals.push(ZERO);
    else return fail(`Part ${n + 1}: give a total, or a quantity and a unit price.`);
  }
  if (opts.lastTakesRest) {
    const rest = origTotal - totals.slice(0, -1).reduce((a, b) => a + b, ZERO);
    if (rest < ZERO) return fail("The first parts already add up to more than the original line.");
    totals[totals.length - 1] = rest;
  }
  const sum = totals.reduce((a, b) => a + b, ZERO);
  if (sum !== origTotal) return fail(`The parts add up to ${fromMinor(sum, cur)}, but the line is ${fromMinor(origTotal, cur)}: ${fromMinor(sum - origTotal, cur)} ${sum > origTotal ? "too much" : "short"}.`);
  const lines = parts.map<InvoiceLineItem>((p, n) => {
    const quantity = dec(p.quantity) ? p.quantity!.trim() : "1";
    const unitPrice = dec(p.unitPrice) ? p.unitPrice!.trim() : dec(p.quantity) ? unitFrom(totals[n], quantity, cur) : fromMinor(totals[n], cur);
    const rate = p.taxRate ?? orig.taxRate;
    return { id: mkId(orig.id, n), description: clean(p.description), quantity, unitPrice, total: fromMinor(totals[n], cur), kind: p.kind ?? orig.kind, ...(rate !== undefined ? { taxRate: rate } : {}), ...(orig.action ? { action: orig.action } : {}) };
  });
  const next = withLines(inv, [...inv.lineItems.slice(0, idx), ...lines, ...inv.lineItems.slice(idx + 1)]);
  return { ok: true, invoice: note({ ...next, edits: dropLineEdits(inv.edits, [orig.id]) }, `lines:split:${orig.id}`, `${clean(orig.description).slice(0, 120)} ${orig.total}`, `${parts.length} lines`, at) };
}

/** Combine rows into one: descriptions are joined, totals added to the minor unit. Rows must share a kind and tax rate. */
export function mergeLines(inv: Invoice, ids: string[], at: ISODate, opts: { description?: string } = {}): LineEditResult {
  const set = new Set(ids);
  const rows = inv.lineItems.filter((l) => set.has(l.id));
  if (rows.length < 2 || rows.length !== set.size) return fail("Choose two or more lines to combine.");
  const cur = inv.currency;
  if (new Set(rows.map((l) => l.kind)).size > 1) return fail("An item and a fee cannot be combined.");
  if (new Set(rows.map((l) => l.taxRate ?? "")).size > 1) return fail("These lines have different tax rates, so combining them would hide that.");
  const total = rows.reduce((a, l) => a + toMinor(l.total, cur), ZERO);
  const samePrice = rows.every((l) => dec(l.unitPrice) && sameDec(l.unitPrice, rows[0].unitPrice));
  const places = Math.max(...rows.map((l) => toQty(dec(l.quantity) ? l.quantity : "1").places));
  const quantity = samePrice ? fromScaled(rows.reduce((a, l) => { const q = toQty(dec(l.quantity) ? l.quantity : "1"); return a + q.n * BigInt(10) ** BigInt(places - q.places); }, ZERO), places) : "1";
  const parts: string[] = [];
  for (const l of rows) { const d = clean(l.description); if (d && !parts.some((p) => p.toLowerCase() === d.toLowerCase())) parts.push(d); }
  const first = rows[0];
  const merged: InvoiceLineItem = { id: first.id, description: clean(opts.description ?? parts.join(" ")), quantity, unitPrice: samePrice ? first.unitPrice : fromMinor(total, cur), total: fromMinor(total, cur), kind: first.kind, ...(first.taxRate !== undefined ? { taxRate: first.taxRate } : {}), ...(first.action ? { action: first.action } : {}) };
  if (!merged.description) return fail("The combined line needs a description.");
  const lines: InvoiceLineItem[] = [];
  for (const l of inv.lineItems) { if (l.id === first.id) lines.push(merged); else if (!set.has(l.id)) lines.push(l); }
  const next = withLines(inv, lines);
  return { ok: true, invoice: note({ ...next, edits: dropLineEdits(inv.edits, ids) }, `lines:merge:${first.id}`, `${rows.length} lines, ${merged.total}`, "1 line", at) };
}
function fromScaled(n: bigint, places: number, trim = true): string {
  if (places === 0) return n.toString();
  const s = n.toString().padStart(places + 1, "0"), out = `${s.slice(0, -places)}.${s.slice(-places)}`;
  return trim ? out.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") : out;
}

/** Correct what a line says (the reader misread a digit or ran two columns together). A changed quantity or price re-prices the line unless a total is given. */
export function fixLine(inv: Invoice, lineId: string, patch: LinePatch, at: ISODate): LineEditResult {
  const idx = inv.lineItems.findIndex((l) => l.id === lineId);
  if (idx < 0) return fail("That line no longer exists.");
  const l = inv.lineItems[idx], cur = inv.currency;
  for (const k of ["quantity", "unitPrice", "total"] as const) if (patch[k] !== undefined && !dec(patch[k])) return fail(`${k === "unitPrice" ? "Unit price" : k === "quantity" ? "Quantity" : "Total"} must be an amount, zero or more.`);
  if (patch.taxRate !== undefined && patch.taxRate !== "" && (!dec(patch.taxRate) || Number(patch.taxRate) > 100)) return fail("Tax rate must be a percentage from 0 to 100.");
  if (patch.description !== undefined && !clean(patch.description)) return fail("A line needs a description.");
  const quantity = patch.quantity?.trim() ?? l.quantity, unitPrice = patch.unitPrice?.trim() ?? l.unitPrice;
  const repriced = patch.total === undefined && (patch.quantity !== undefined || patch.unitPrice !== undefined);
  const total = patch.total !== undefined ? fromMinor(toMinor(patch.total, cur), cur) : repriced ? fromMinor(mulMinor(quantity, unitPrice, cur), cur) : l.total;
  const taxRate = patch.taxRate === undefined ? l.taxRate : patch.taxRate === "" ? undefined : patch.taxRate.trim();
  const fixed: InvoiceLineItem = { ...l, description: patch.description !== undefined ? clean(patch.description) : l.description, quantity, unitPrice, total, kind: patch.kind ?? l.kind };
  if (taxRate !== undefined) fixed.taxRate = taxRate; else delete fixed.taxRate;
  const changed = (["description", "quantity", "unitPrice", "total", "taxRate", "kind"] as const).filter((k) => fixed[k] !== l[k]);
  if (!changed.length) return { ok: true, invoice: inv };
  let next: Invoice = { ...inv, lineItems: inv.lineItems.map((x, i) => (i === idx ? fixed : x)) };
  for (const k of changed) {
    if (k === "description" || k === "kind") { next = note(next, `lines:fix:${l.id}:${k}`, String(l[k]), String(fixed[k]), at); continue; }
    const key = `line:${l.id}:${k}`, original = inv.edits?.[key]?.from ?? String(l[k] ?? "");
    const rest = Object.fromEntries(Object.entries(next.edits ?? {}).filter(([e]) => e !== key));
    next = { ...next, edits: String(fixed[k] ?? "") === original ? rest : { ...rest, [key]: { from: original, to: String(fixed[k] ?? ""), at } } };
  }
  if (next.edits && !Object.keys(next.edits).length) { const { edits: _e, ...rest } = next; void _e; next = rest; }
  return { ok: true, invoice: next };
}

export interface LinePreviewRow { id: string; description: string; computed: string; stated: string; slip: string }
export interface LinePreview {
  rows: LinePreviewRow[];
  itemSum: string; feeSum: string;
  /** Stated subtotal minus the item lines. Zero when they agree. */
  subtotalGap: string;
  /** Stated tax minus the tax the lines imply at their rates. "0.00" when tax cannot be checked. */
  taxGap: string;
  /** Stated total minus what the lines, discounts and tax add up to. */
  totalGap: string;
  proof: TotalProof | null;
}
/** What the bill looks like after an edit: per-line slips and the whole-bill discrepancy proof, recomputed in minor units. */
export function previewLines(inv: Invoice): LinePreview {
  const cur = inv.currency;
  const rows = inv.lineItems.map((l) => { const c = mulMinor(l.quantity, l.unitPrice, cur), t = toMinor(l.total, cur); return { id: l.id, description: l.description, computed: fromMinor(c, cur), stated: fromMinor(t, cur), slip: fromMinor(t - c, cur) }; });
  const sum = (kind: InvoiceLineItem["kind"]) => inv.lineItems.filter((l) => l.kind === kind).reduce((a, l) => a + toMinor(l.total, cur), ZERO);
  const itemSum = sum("item"), feeSum = sum("fee");
  const proof = totalProof(inv);
  const step = (k: string) => proof?.steps.find((s) => s.key === k)?.amount ?? fromMinor(ZERO, cur);
  return { rows, itemSum: fromMinor(itemSum, cur), feeSum: fromMinor(feeSum, cur), subtotalGap: fromMinor(toMinor(inv.subtotal, cur) - itemSum, cur), taxGap: step("tax"), totalGap: proof?.gap ?? fromMinor(ZERO, cur), proof };
}
