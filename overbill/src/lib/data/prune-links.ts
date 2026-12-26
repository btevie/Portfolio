import { rechainWorkpaper } from "../ap/workpaper";
import type { AppState } from "../types";

/** Records that point at bills, vendors or cases which have just been removed. Everything else in the state is left as it was. */
export interface Gone { invoices: ReadonlySet<string>; vendors: ReadonlySet<string>; cases: ReadonlySet<string> }

const without = <T>(o: Record<string, T> | undefined, drop: (key: string) => boolean): Record<string, T> | undefined => {
  if (!o) return o;
  const kept = Object.fromEntries(Object.entries(o).filter(([k]) => !drop(k)));
  return Object.keys(kept).length ? kept : undefined;
};
const strip = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/**
 * Removing sample data (or clearing everything) must not leave snoozes, approvals, payee checks, workpaper lines, deals or exceptions
 * that still name a removed bill, vendor or case: their amounts and names would keep showing up with nothing behind them.
 * `invoicesLeft` is how many bills remain; period sign-offs and period/file workpaper lines describe the whole set, so they go only when it is empty.
 */
export function pruneLinks(s: AppState, gone: Gone, invoicesLeft: number): AppState {
  const inv = (id: string) => gone.invoices.has(id), ven = (id: string) => gone.vendors.has(id);
  const ofInvoice = (k: string) => [...gone.invoices].some((id) => k === id || k.startsWith(`${id}:`));
  const ap = s.ap && strip({
    ...s.ap,
    payeeBaselines: without(s.ap.payeeBaselines, ven), verified: without(s.ap.verified, inv), coding: without(s.ap.coding, inv), tags: without(s.ap.tags, inv),
    signoffs: invoicesLeft === 0 ? undefined : s.ap.signoffs,
    workpaper: s.ap.workpaper && rechainWorkpaper(s.ap.workpaper, (e) => {
      const [kind, id = ""] = [e.ref.split(":")[0], e.ref.slice(e.ref.indexOf(":") + 1)];
      return (kind === "inv" && inv(id)) || (kind === "finding" && inv(id.split(":")[0])) || (kind === "vendor" && ven(id)) || (invoicesLeft === 0 && (kind === "period" || kind === "file"));
    }),
  });
  const deals = s.guard?.deals?.filter((d) => !ven(d.vendorId)).map((d) => (d.ack !== undefined && inv(d.ack) ? { ...d, ack: undefined } : d));
  const guard = s.guard && strip({ ...s.guard, deals: deals?.length ? deals : undefined, rails: without(s.guard.rails, (k) => gone.vendors.has(k.split(":")[0])) });
  const plan = s.plan && { ...s.plan, vendorIds: s.plan.vendorIds.filter((v) => !ven(v)) };
  return strip({
    ...s,
    snoozes: without(s.snoozes, (k) => (k.startsWith("inv:") && inv(k.slice(4))) || (k.startsWith("case:") && gone.cases.has(k.slice(5)))),
    triage: without(s.triage, ofInvoice),
    ap: ap && Object.keys(ap).length ? ap : undefined,
    guard: guard && Object.keys(guard).length ? guard : undefined,
    plan: plan && plan.vendorIds.length ? plan : undefined,
    settings: { ...s.settings, exceptions: s.settings.exceptions.filter((e) => !ven(e.vendorId)) },
  });
}
