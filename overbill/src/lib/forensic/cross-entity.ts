/**
 * Cross-entity and cross-workspace comparison. Reads only books already in this browser (the active workspace and the parked ones) and
 * finds the same charge billed to two entities, the same item at different prices for the same vendor, and one purchase split across
 * entities to stay under an approval limit. Different currencies are never compared or added.
 */
import { daysBetween, normalizeDescription, normalizeInvoiceNumber, normalizeVendor, parseISO } from "../audit/normalize";
import { parseStoredState } from "../data/validate-state";
import { toMinor } from "../engine/minor";
import type { AppState, Invoice, Vendor } from "../types";
import { fromMicro, lineMinor, micro, minorStr, show } from "./money";
import { readRegistry, type KeyStore } from "../pro/workspaces";

export interface Entity { id: string; name: string; currency: string; invoices: Invoice[]; vendors: Vendor[] }
export interface Ref { entityId: string; entityName: string; invoiceId: string; number: string; date: string; total: string; lineId?: string }
export type CrossKind = "duplicate_charge" | "rate_disparity" | "split_billing";
export interface CrossHit {
  id: string; kind: CrossKind; vendorName: string; currency: string; refs: Ref[];
  /** Integer minor units: the amount to claim back (duplicate), the indicative overpayment (rate), or "0" (a control issue with no claim). */
  claimMinor: string; title: string; detail: string; baseline?: string;
}

const live = (i: Invoice) => !i.isCredit && !i.voided && i.extraction !== "mock";
const WINDOW = 5, SPLIT_WINDOW = 7;
const ref = (e: Entity, i: Invoice, lineId?: string): Ref => ({ entityId: e.id, entityName: e.name, invoiceId: i.id, number: i.number, date: i.date, total: i.total, ...(lineId ? { lineId } : {}) });

interface Row { e: Entity; i: Invoice; key: string; minor: bigint; t: number }
function rows(entities: Entity[]): Row[] {
  const out: Row[] = [];
  for (const e of entities) for (const i of e.invoices) { const t = parseISO(i.date); if (live(i) && t !== null) out.push({ e, i, key: normalizeVendor(i.vendorName), minor: toMinor(i.total, i.currency), t }); }
  return out;
}

export function duplicateCharges(entities: Entity[]): CrossHit[] {
  const all = rows(entities), hits: CrossHit[] = [];
  const groups = new Map<string, Row[]>();
  for (const r of all) groups.set(`${r.key}|${r.i.currency}`, [...(groups.get(`${r.key}|${r.i.currency}`) ?? []), r]);
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const parent = g.map((_, k) => k), find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    for (let a = 0; a < g.length; a++) for (let b = a + 1; b < g.length; b++) {
      if (g[a].e.id === g[b].e.id) continue; // inside one entity the audit's own duplicate rules apply
      const na = normalizeInvoiceNumber(g[a].i.number), same = na !== "" && na === normalizeInvoiceNumber(g[b].i.number);
      const near = g[a].minor > BigInt(0) && g[a].minor === g[b].minor && Math.abs(daysBetween(g[a].t, g[b].t)) <= WINDOW;
      if (same || near) parent[find(a)] = find(b);
    }
    const clusters = new Map<number, Row[]>();
    g.forEach((r, k) => clusters.set(find(k), [...(clusters.get(find(k)) ?? []), r]));
    for (const c of clusters.values()) {
      if (new Set(c.map((r) => r.e.id)).size < 2) continue;
      c.sort((a, b) => a.t - b.t || a.i.createdAt - b.i.createdAt);
      const cur = c[0].i.currency, claim = c.slice(1).reduce((s, r) => s + r.minor, BigInt(0));
      hits.push({ id: `x:dup:${c.map((r) => `${r.e.id}/${r.i.id}`).sort().join(",")}`, kind: "duplicate_charge", vendorName: c[0].i.vendorName, currency: cur, refs: c.map((r) => ref(r.e, r.i)), claimMinor: minorStr(claim),
        title: `Same charge billed to ${new Set(c.map((r) => r.e.name)).size} entities: ${c[0].i.vendorName}`,
        detail: `${c.map((r) => `${r.e.name}: ${r.i.number} on ${r.i.date} for ${show(r.minor, cur)}`).join("; ")}. The first bill (${c[0].e.name}) is kept; the other ${c.length - 1} total ${show(claim, cur)}.`, baseline: `Earliest bill: ${c[0].e.name} ${c[0].i.number} dated ${c[0].i.date}` });
    }
  }
  return hits.sort((a, b) => (BigInt(b.claimMinor) > BigInt(a.claimMinor) ? 1 : -1));
}

/** The same item, same vendor, same currency, priced differently in different entities: the lowest price is the baseline. `toleranceBp`: basis points of the lowest price that are ignored. */
export function rateDisparities(entities: Entity[], toleranceBp = 100): CrossHit[] {
  const latest = new Map<string, Map<string, { e: Entity; i: Invoice; line: Invoice["lineItems"][number]; unit: bigint }>>();
  for (const e of entities) for (const i of [...e.invoices].filter(live).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)) for (const line of i.lineItems) {
    if (line.kind !== "item") continue;
    const unit = micro(line.unitPrice), d = normalizeDescription(line.description);
    if (unit <= BigInt(0) || !d) continue;
    const k = `${normalizeVendor(i.vendorName)}|${i.currency}|${d}`;
    if (!latest.has(k)) latest.set(k, new Map());
    latest.get(k)!.set(e.id, { e, i, line, unit }); // later bills overwrite earlier ones: the entity's current price
  }
  const hits: CrossHit[] = [];
  for (const [k, byEntity] of latest) {
    if (byEntity.size < 2) continue;
    const list = [...byEntity.values()], min = list.reduce((m, x) => (x.unit < m.unit ? x : m));
    const high = list.filter((x) => x.unit * BigInt(10_000) > min.unit * BigInt(10_000 + toleranceBp));
    if (!high.length) continue;
    const cur = min.i.currency, claim = high.reduce((s, x) => s + lineMinor(x.unit - min.unit, x.line.quantity, cur), BigInt(0));
    if (claim <= BigInt(0)) continue;
    hits.push({ id: `x:rate:${k}`, kind: "rate_disparity", vendorName: min.i.vendorName, currency: cur, refs: list.map((x) => ref(x.e, x.i, x.line.id)), claimMinor: minorStr(claim),
      title: `Different prices for "${min.line.description}" at ${min.i.vendorName}`,
      detail: `${list.map((x) => `${x.e.name} ${fromMicro(x.unit)}`).join(", ")} per unit. The lowest is ${fromMicro(min.unit)} (${min.e.name}). On the latest quantities the higher prices cost ${show(claim, cur)} more. This is a lead to renegotiate or claim, not proof of an error.`,
      baseline: `Lowest price: ${min.e.name}, bill ${min.i.number} dated ${min.i.date}, ${fromMicro(min.unit)} per unit` });
  }
  return hits.sort((a, b) => (BigInt(b.claimMinor) > BigInt(a.claimMinor) ? 1 : -1));
}

/** One vendor's bills to different entities, close together, each under the limit and together over it. `limits`: approval limit per currency. */
export function splitBilling(entities: Entity[], limits: Record<string, string> | undefined): CrossHit[] {
  const hits = new Map<string, CrossHit>(), all = rows(entities).sort((a, b) => a.t - b.t);
  for (const a of all) {
    const lim = limits?.[a.i.currency];
    if (!lim) continue;
    const thr = toMinor(lim, a.i.currency);
    if (thr <= BigInt(0)) continue;
    const group = all.filter((b) => b.key === a.key && b.i.currency === a.i.currency && Math.abs(daysBetween(a.t, b.t)) <= SPLIT_WINDOW && b.minor < thr && b.minor * BigInt(5) >= thr * BigInt(2));
    if (new Set(group.map((r) => r.e.id)).size < 2 || !group.some((r) => r.i.id === a.i.id)) continue;
    const sum = group.reduce((s, r) => s + r.minor, BigInt(0));
    if (sum < thr) continue;
    const id = `x:split:${group.map((r) => `${r.e.id}/${r.i.id}`).sort().join(",")}`;
    if (!hits.has(id)) hits.set(id, { id, kind: "split_billing", vendorName: a.i.vendorName, currency: a.i.currency, refs: group.map((r) => ref(r.e, r.i)), claimMinor: "0",
      title: `Possible split billing: ${a.i.vendorName}`, detail: `${group.map((r) => `${r.e.name} ${r.i.number} ${show(r.minor, r.i.currency)}`).join(" + ")} = ${show(sum, a.i.currency)} within ${SPLIT_WINDOW} days. Each is under the ${show(thr, a.i.currency)} limit; together they pass it.`, baseline: `Approval limit ${show(thr, a.i.currency)}` });
  }
  return [...hits.values()];
}

export function compareEntities(entities: Entity[], opts: { limits?: Record<string, string>; toleranceBp?: number } = {}): CrossHit[] {
  return [...duplicateCharges(entities), ...rateDisparities(entities, opts.toleranceBp), ...splitBilling(entities, opts.limits)];
}

export interface Loaded { entities: Entity[]; skipped: { id: string; name: string; reason: string }[] }
const PARK = "overbill-ws:";
/** The active books (passed in) and every parked workspace in this browser's storage. Nothing is fetched; unreadable workspaces are listed with the reason. */
export function loadEntities(store: KeyStore, active: AppState): Loaded {
  const reg = readRegistry(store), entities: Entity[] = [], skipped: Loaded["skipped"] = [];
  for (const w of reg.list) {
    if (w.id === reg.active) { entities.push({ id: w.id, name: w.name, currency: w.currency, invoices: active.invoices, vendors: active.vendors }); continue; }
    const raw = store.getItem(`${PARK}${w.id}:overbill:v1`);
    if (raw === null) { skipped.push({ id: w.id, name: w.name, reason: "no saved books (sealed by the app lock, or empty)" }); continue; }
    const p = parseStoredState(raw);
    if (!p) { skipped.push({ id: w.id, name: w.name, reason: "could not be read" }); continue; }
    entities.push({ id: w.id, name: w.name, currency: w.currency, invoices: p.state.invoices, vendors: p.state.vendors });
  }
  return { entities, skipped };
}
