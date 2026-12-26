/** Nash bargaining with equal weight: split the room between your best alternative and the most it is worth the vendor to pay. */
export interface CounterInput { claimCents: number; offerCents: number; /** Net value of your best route other than accepting. */ batnaCents: number; /** Chance that route gets the claim paid, basis points. */ winBps: number; /** What fighting it costs the vendor. */ vendorCostCents: number }
export interface Counter { verdict: "accept" | "counter"; counterCents: number; floorCents: number; ceilingCents: number }

export function counterOffer(i: CounterInput): Counter {
  const floor = Math.min(i.claimCents, Math.max(0, i.batnaCents));
  const ceiling = Math.min(i.claimCents, Math.round((i.claimCents * i.winBps) / 10_000) + Math.max(0, i.vendorCostCents));
  // No room means they should not rationally pay more than your alternative: the offer stands or you escalate.
  const fair = ceiling > floor ? Math.round((floor + ceiling) / 2) : floor;
  return { verdict: i.offerCents >= fair ? "accept" : "counter", counterCents: fair, floorCents: floor, ceilingCents: ceiling };
}
