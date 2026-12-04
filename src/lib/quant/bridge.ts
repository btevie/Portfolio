import { D, Decimal, str2 } from "../audit/money";
import { normalizeDescription } from "../audit/normalize";
import type { Invoice } from "../types";

export interface BridgeStep { label: string; delta: string }
export interface Bridge { from: string; to: string; steps: BridgeStep[] }

/** Why this bill differs from an earlier one. Steps always add up: from + deltas = to. */
export function varianceBridge(prev: Invoice, cur: Invoice): Bridge | null {
  if (prev.currency !== cur.currency) return null;
  const group = (i: Invoice) => {
    const m = new Map<string, { label: string; total: Decimal }>();
    for (const l of i.lineItems) {
      const k = normalizeDescription(l.description), g = m.get(k);
      m.set(k, { label: g?.label ?? l.description, total: (g?.total ?? D(0)).plus(D(l.total)) });
    }
    return m;
  };
  const a = group(prev), b = group(cur), steps: BridgeStep[] = [];
  let explained = D(0);
  const add = (label: string, d: Decimal) => { if (!d.isZero()) { steps.push({ label, delta: str2(d) }); explained = explained.plus(d); } };
  for (const [k, g] of b) add(a.has(k) ? `Changed: ${g.label}` : `New: ${g.label}`, g.total.minus(a.get(k)?.total ?? 0));
  for (const [k, g] of a) if (!b.has(k)) add(`Removed: ${g.label}`, g.total.neg());
  add("Tax change", D(cur.taxAmount).minus(D(prev.taxAmount)));
  add("Discounts, rounding and other", D(cur.total).minus(D(prev.total)).minus(explained));
  return { from: str2(D(prev.total)), to: str2(D(cur.total)), steps };
}
