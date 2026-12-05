import { D } from "../audit/money";

export interface SettlementInput {
  claimCents: number;
  offerCents: number;
  /** What an hour of your time is worth (cents). */
  hourlyCents: number;
  /** Tax you would owe on money back, in basis points: use it only if you deducted the original cost. */
  taxBps: number;
}
export type RouteId = "accept" | "notice" | "ombudsman" | "chargeback";
/** Editable starting assumptions, not measured success rates. */
export const ROUTES: Record<Exclude<RouteId, "accept">, { label: string; winBps: number; minutes: number; days: number; feeCents: number }> = {
  notice: { label: "Formal notice, then settle", winBps: 4500, minutes: 30, days: 14, feeCents: 0 },
  ombudsman: { label: "Ombudsman or dispute body", winBps: 6000, minutes: 150, days: 120, feeCents: 0 },
  chargeback: { label: "Card chargeback / bank refund claim", winBps: 5500, minutes: 60, days: 60, feeCents: 0 },
};
const YEARLY_COST_OF_WAITING_BPS = 800;

export interface RouteResult { id: RouteId; label: string; netCents: number; days: number; effortCents: number; /** Chance of full recovery needed to beat accepting, in basis points; null when no chance would. */ breakEvenBps: number | null }

/** Net value of taking the offer now against each way of pushing on. If escalating fails, the offer is assumed gone. */
export function evaluateSettlement(i: SettlementInput, assume: Partial<Record<Exclude<RouteId, "accept">, Partial<(typeof ROUTES)["notice"]>>> = {}): { routes: RouteResult[]; best: RouteId } {
  const int = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
  const claim = int(i.claimCents), offer = Math.min(claim, int(i.offerCents)), tax = Math.min(10_000, int(i.taxBps));
  const afterTax = (c: number) => D(c).times(10_000 - tax).div(10_000);
  const accept = afterTax(offer).round().toNumber();
  const routes: RouteResult[] = [{ id: "accept", label: "Accept the offer now", netCents: accept, days: 0, effortCents: 0, breakEvenBps: null }];
  for (const id of Object.keys(ROUTES) as (keyof typeof ROUTES)[]) {
    const a = { ...ROUTES[id], ...assume[id] };
    const effort = D(int(i.hourlyCents)).times(int(a.minutes)).div(60).plus(int(a.feeCents)).round().toNumber();
    const full = afterTax(claim).times(D(1).minus(D(YEARLY_COST_OF_WAITING_BPS).div(10_000).times(int(a.days)).div(365)));
    const need = full.gt(0) ? D(accept + effort).div(full).times(10_000).ceil().toNumber() : Infinity;
    routes.push({ id, label: a.label, netCents: full.times(Math.min(10_000, int(a.winBps))).div(10_000).minus(effort).round().toNumber(), days: a.days, effortCents: effort, breakEvenBps: need <= 10_000 ? need : null });
  }
  return { routes, best: routes.reduce((a, b) => (b.netCents > a.netCents ? b : a)).id };
}
