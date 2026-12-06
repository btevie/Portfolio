/** One plain sentence per Forensic readout. Each restates its figure and never claims more than the figure shows. */
export const outlierTake = (z: number | null) => z === null ? "Too little history to say whether this total is unusual."
  : Math.abs(z) < 3.5 ? "This total is within the vendor's usual spread." : `This total is far ${z > 0 ? "above" : "below"} what this vendor usually bills.`;

export const mathTake = (deltas: number[], linesOff: number, repeated: number) =>
  deltas.some((d) => d !== 0) || linesOff ? "Some printed figures do not match the recalculated ones." : repeated ? "The sums add up, but some lines appear more than once." : "The printed figures add up.";

export const rulesTake = (findings: number) => findings ? `The standard checks raised ${findings} point${findings === 1 ? "" : "s"} to look at.` : "The standard checks raised nothing.";

export function bridgeTake(from: number, to: number, steps: { label: string; delta: number }[]) {
  if (Math.abs(to - from) < 0.005) return "The total is the same as last time.";
  const way = to > from ? 1 : -1, main = steps.filter((s) => s.delta * way > 0).sort((a, b) => (b.delta - a.delta) * way)[0];
  return `This bill is ${way > 0 ? "higher" : "lower"} than the previous one${main ? `, mostly from “${main.label}”` : ""}.`;
}

export const bandTake = (band: [number, number] | null, total: number) => !band ? "Not enough history for a normal range yet."
  : total > band[1] ? "This bill is above the normal range." : total < Math.max(0, band[0]) ? "This bill is below the normal range." : "This bill is inside the normal range.";

export const priorityTake = (title: string) => `Start with “${title}”.`;

export const tailTake = (c: { jointAnomaly: boolean; brokeConstant: unknown[] } | null) => !c ? "Too little history to compare the numbers together."
  : c.jointAnomaly ? "The mix of numbers is unusual, even though each looks normal alone." : c.brokeConstant.length ? "Something that never changed before has changed." : "The numbers fit together as they usually do.";

export const filterTake = (excessCents: number | null) => excessCents === null ? "Too little history to forecast this bill." : excessCents > 0 ? "This bill is higher than the forecast range." : "This bill is not above the forecast range.";

export const cycleTake = (bills: number, cycles: number, latest: boolean) => bills < 6 ? "Too few bills to spot a repeating pattern." : !cycles ? "No regular high-bill pattern shows up." : latest ? "High bills repeat on a schedule, and this is one of them." : "High bills repeat on a schedule; this is not one of them.";

export const leakTake = (n: number) => n ? "A fee or tax mismatch here also shows up on other bills." : "Nothing here repeats across bills.";

export const planTake = (best: string | null) => best === null ? "There is nothing to dispute on this bill." : best === "none" ? "Chasing this is probably not worth the effort." : "On the model's assumptions, disputing is worth it.";

export const proofTake = (ready: boolean) => ready ? "Keep the receipt to show later that the audit has not changed." : "No receipt can be made for this bill.";

export const redTeamTake = (caught: number, total: number) => caught === total ? "The checks caught every test trick." : `The checks missed ${total - caught} of ${total} test tricks, so look at those areas yourself.`;

export const driftTake = (d: { drifted: boolean } | null) => !d ? "Too little history to compare line amounts." : d.drifted ? "The mix of line amounts has changed more than usual." : "The mix of line amounts looks as usual.";

export const wealthTake = (crossed: boolean) => crossed ? "Totals have kept climbing more than chance would explain." : "No sustained climb in totals has been shown.";

export const stopTake = (s: { solution: { now: string } | null } | null) => !s ? "There is no disputed money to time." : !s.solution ? "The date has passed, so check what options remain." : ({ Wait: "Waiting looks best this week.", Counter: "Replying with a counter looks best this week.", Escalate: "Taking it to an outside body looks best now.", Settle: "Accepting the offer looks best." } as Record<string, string>)[s.solution.now] ?? "See the suggested step.";

export const hodgeTake = (share: number | null) => share === null ? "There are no fee lines to trace." : share > 0.01 ? "Some fee money appears to go round in a loop between vendors." : "Fee money flows one way, with no loop worth noting.";

export const fisherTake = (distance: number | null) => distance === null ? "Too little history to measure surprise." : distance < 0.5 ? "This bill barely changes the picture of this vendor." : distance < 1.5 ? "This bill shifts the picture of this vendor somewhat." : "This bill is a big surprise for this vendor.";

export const shapeTake = (hasShape: boolean, split: boolean) => split ? "Bills close together add up past your limit, each staying under it." : hasShape ? "The history shows no sign of bills split under your limit." : "Too few bills to describe the history.";

export const fingerprintTake = "A matching code later means this bill and its findings are unchanged.";

export function matrixTake(points: { vendorName: string; currency: string; errorRate: number }[]) {
  const top = [...points].sort((a, b) => b.errorRate - a.errorRate)[0];
  return !top || top.errorRate === 0 ? "No vendor here has open findings." : `${top.vendorName} (${top.currency}) has the highest share of flagged bills.`;
}

export const areaTake = (area: number | null) => area === null ? "Too little history to say which charge moves first." : Math.abs(area) < 0.05 ? "Neither base charges nor fees clearly move first." : area > 0 ? "Base charges tend to move first, then fees." : "Fees tend to move first, then base charges.";

export const pathTake = (unusual: boolean | null) => unusual === null ? "Too little history to compare recent bills." : unusual ? "The recent run of bills moved differently from earlier ones." : "The recent run of bills looks like earlier ones.";

export const bandMissTake = (miss: boolean | null) => miss === null ? "No predicted range yet." : miss ? "This bill falls outside the range earlier bills predicted." : "This bill falls inside the range earlier bills predicted.";

export const stressTake = (worst: string | null) => worst === null ? "Too little history to stress-test." : `If billing is somewhat worse than it looks, plan for up to ${worst} extra per bill.`;

export const leakageTake = (total: number | null) => total === null ? "There is no earlier bill to compare with." : total > 0.005 ? "Part of the change is more than money shifting between lines." : total < -0.005 ? "Line totals fell by more than shifting between lines explains." : "The change can be explained by money shifting between lines.";

export const batchTake = (p: number | null) => p === null ? "Too few bills to compare recent with earlier ones." : p < 0.05 ? "Recent bills look different from earlier undisputed ones." : "No clear difference between recent and earlier bills.";

export const sensitivityTake = (ready: boolean) => ready ? "These show how much the money at risk moves if price, quantity, tax or delay changes a little." : "There is no earlier bill to measure against.";
