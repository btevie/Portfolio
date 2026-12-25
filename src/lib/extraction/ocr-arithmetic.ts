import { D, str2 } from "../audit/money";
import type { ExtractedInvoice, FieldKey } from "./types";

/**
 * Arithmetic digit recovery. When the numbers on an OCR'd invoice do not add up, try the single-character slips OCR really makes
 * (8<->3, 5<->6, 1<->7, 0<->8, 6<->8, a lost decimal point) one field at a time. A repair is applied ONLY when exactly one candidate
 * makes the whole invoice balance to the cent; two or more candidates, or none, leave every figure untouched and flag the fields.
 */
const SWAP: Record<string, string[]> = { "0": ["8"], "1": ["7"], "3": ["8"], "5": ["6"], "6": ["5", "8"], "7": ["1"], "8": ["3", "0", "6"] };

type Path = { kind: "line"; i: number; f: "quantity" | "unitPrice" | "total" } | { kind: "top"; f: "subtotal" | "discounts" | "fees" | "taxAmount" | "total" };
const key = (p: Path) => (p.kind === "line" ? `lines[${p.i}].${p.f}` : p.f);
const get = (e: ExtractedInvoice, p: Path): string => (p.kind === "line" ? e.lines[p.i][p.f] : e[p.f]) ?? "";
function put(e: ExtractedInvoice, p: Path, v: string): ExtractedInvoice {
  if (p.kind === "top") return { ...e, [p.f]: v };
  return { ...e, lines: e.lines.map((l, i) => (i === p.i ? { ...l, [p.f]: v } : l)) };
}

/** Every value one OCR slip away from `v`. */
export function variants(v: string): string[] {
  const out = new Set<string>();
  for (let i = 0; i < v.length; i++) for (const r of SWAP[v[i]] ?? []) out.add(v.slice(0, i) + r + v.slice(i + 1));
  // A lost decimal point: "1270" -> "12.70". Only for whole numbers of at least 3 digits.
  if (/^\d{3,}$/.test(v)) out.add(`${v.slice(0, -2)}.${v.slice(-2)}`);
  out.delete(v);
  return [...out].filter((x) => !/^0\d/.test(x) || x.startsWith("0."));
}

const num = (s: string | undefined) => (s && /^\d+(\.\d+)?$/.test(s.trim()) ? D(s.trim()) : null);
const CENT = D("0.005");

/** Exact checks: every line's qty x unit price = its total, and the lines/discounts/fees/tax add up to the total (to the cent). */
export function balances(e: ExtractedInvoice): boolean {
  if (!e.lines.length) return false;
  const total = num(e.total);
  if (!total) return false;
  let sum = D(0);
  for (const l of e.lines) {
    const t = num(l.total), q = num(l.quantity), u = num(l.unitPrice);
    if (!t) return false;
    if (q && u && q.times(u).minus(t).abs().gt(CENT)) return false;
    sum = sum.plus(t);
  }
  const net = sum.minus(num(e.discounts) ?? 0);
  const fees = num(e.fees) ?? D(0), tax = num(e.taxAmount) ?? D(0);
  // Fees may already be inside the lines (kind "fee"); accept either reading, but one of them must hit the stated total exactly.
  return [net.plus(tax), net.plus(tax).plus(fees), net].some((x) => x.minus(total).abs().lte(CENT));
}

export interface ArithmeticRepair {
  invoice: ExtractedInvoice;
  status: "balanced" | "repaired" | "ambiguous" | "unbalanced";
  /** The repaired field and its before/after, when status is "repaired". */
  fix?: { field: string; from: string; to: string };
  /** Fields where a single digit change would balance the invoice, when status is "ambiguous". */
  candidates?: string[];
}

const topFieldKey: Record<string, FieldKey> = { total: "total" };

export function repairByArithmetic(e: ExtractedInvoice): ArithmeticRepair {
  if (balances(e)) return { invoice: e, status: "balanced" };
  if (!e.lines.length || !num(e.total)) return { invoice: e, status: "unbalanced" };
  const paths: Path[] = [];
  e.lines.forEach((_, i) => (["quantity", "unitPrice", "total"] as const).forEach((f) => paths.push({ kind: "line", i, f })));
  (["subtotal", "discounts", "fees", "taxAmount", "total"] as const).forEach((f) => paths.push({ kind: "top", f }));
  const hits: { path: Path; value: string }[] = [];
  for (const p of paths) {
    const cur = get(e, p);
    if (!/^\d+(\.\d+)?$/.test(cur)) continue;
    for (const v of variants(cur)) if (balances(put(e, p, v))) hits.push({ path: p, value: v });
  }
  // The stated total is the check itself. With no tax row there is no second witness for it, so it is never rewritten
  // (the subtotal cannot be one: the reader fills it in from the lines when the bill prints none).
  const unbacked = hits.length === 1 && key(hits[0].path) === "total" && !num(e.taxAmount)?.gt(0);
  if (hits.length === 1 && !unbacked) {
    const h = hits[0];
    return { invoice: put(e, h.path, h.value), status: "repaired", fix: { field: key(h.path), from: get(e, h.path), to: h.value } };
  }
  if (hits.length > 1) {
    const names = [...new Set(hits.map((h) => key(h.path)))];
    return { invoice: { ...e, lowConfidence: [...new Set([...(e.lowConfidence ?? []), topFieldKey.total])] as FieldKey[], notes: [...(e.notes ?? []), `The figures do not add up and more than one digit could explain it (${names.join(", ")}). Check these against the original before continuing.`] }, status: "ambiguous", candidates: names };
  }
  return { invoice: e, status: "unbalanced" };
}

/** Applies the repair to a freshly read invoice and records, in plain words, what happened. */
export function applyArithmeticRepair(e: ExtractedInvoice): ExtractedInvoice {
  const r = repairByArithmetic(e);
  if (r.status === "repaired" && r.fix) {
    const money = (v: string) => (v.includes(".") ? v : str2(D(v)));
    // Suggestions written before this repair were about the unrepaired figures.
    const { conflicts, notes = [], ...rest } = r.invoice;
    const kept = conflicts?.rows.length ? { conflicts: { ...conflicts, repairs: undefined } } : {};
    return { ...rest, ...kept, notes: [...notes.filter((n) => !n.startsWith("Needs Review, possible fix")), `OCR digit repaired & verified by exact invoice math: ${r.fix.field} ${r.fix.from} -> ${money(r.fix.to)}. Please confirm.`] };
  }
  return r.invoice;
}
