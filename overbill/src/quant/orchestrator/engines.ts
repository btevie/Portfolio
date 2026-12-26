import { formatMoney } from "@/lib/audit/money";
import { invoiceExposure } from "@/lib/data/selectors";
import { centsToString, toCents } from "@/lib/quant/extreme/core";
import type { AppState, Invoice } from "@/lib/types";
import * as one from "@/quant/frontier";
import * as two from "@/quant/frontier2";
import * as three from "@/quant/frontier3";
import * as four from "@/quant/frontier4";
import { proofFor, rankChannels, statementDrift } from "@/quant/frontier5";
import { describeSample } from "@/quant/level19/stable";
import { MIN_RELIABLE, readout } from "@/quant/level21/calibration";
import { auditLevels, verdicts, type LevelAudit } from "@/quant/levels";
import * as five from "@/quant/levels58";
import * as sixteen from "@/quant/levels16to18";
import { flat, need, ok, type Engine, type Outcome, type QuantAuditInput } from "./types";

/**
 * Every per-bill engine, in level order. Each one calls the same adapter its drawer calls and only words the answer.
 * Levels 19 to 21 are not listed: 19 is the finite-number guard used on every result, 20 is a test-only backtest,
 * and 21 is the rule that no percentage is shown on fewer than MIN_RELIABLE outcomes.
 */

// The adapters read these four fields of the state and nothing else.
const stateOf = (i: QuantAuditInput) => ({ invoices: i.invoices, recovery: i.recovery, vendors: i.vendors, medicalBills: i.medicalBills }) as unknown as AppState;
const money = (inv: Invoice, v: number) => formatMoney(v.toFixed(2), inv.currency);
const cents = (inv: Invoice, v: number) => formatMoney(centsToString(Math.round(v)), inv.currency);
const totals = (i: QuantAuditInput, inv: Invoice) => one.vendorSeries(inv, i.invoices).slice(0, -1).map((b) => Number(b.total));

/** An engine gave nothing: say whether the history is too short, or long enough but with no variation to measure. */
function none(values: number[], min: number, wanted: string): Outcome {
  return values.length >= min && describeSample(values, min).state === "DEGENERATE_VARIANCE"
    ? flat("The earlier figures are all the same, so there is no spread to measure this against.")
    : need(wanted);
}

// Levels 9 to 12 share one pass over the history; it is worked out once per input.
const levelRuns = new WeakMap<QuantAuditInput, LevelAudit>();
function levels(i: QuantAuditInput, inv: Invoice): LevelAudit {
  let a = levelRuns.get(i);
  if (!a) levelRuns.set(i, (a = auditLevels(inv, i.invoices, new Set(i.vendors.filter((v) => v.billing === "variable").map((v) => v.id)))));
  return a;
}
const said = (i: QuantAuditInput, inv: Invoice, id: string) => verdicts(levels(i, inv), (c) => cents(inv, c), (d) => d).find((v) => v.id === id)?.text;

export const ENGINES: readonly Engine[] = [
  // Level 1
  { id: "drift", level: "1", title: "Has the billing pattern shifted?", run: (i, inv) => {
    const d = one.drift(inv, i.invoices);
    return d ? ok({ distance: d.distance, unsmoothed: d.exact, usualUpTo: d.limit }, d.drifted ? "The spread of line amounts has moved further than this vendor's bills usually do." : "The line amounts are spread as usual.", d.drifted) : none(totals(i, inv), 4, "Needs 4 earlier bills with line amounts.");
  } },
  { id: "evidence", level: "1", title: "Strength of evidence over time", run: (i, inv) => {
    const w = one.wealth(inv, i.invoices), crossed = w.crossedAt >= 0;
    return ok({ wealth: w.last.wealth, threshold: w.threshold, p: w.last.p, bills: w.steps.length }, crossed ? "Totals have kept ranking unusually high." : "Not enough to say totals keep ranking unusually high.", crossed);
  } },
  { id: "timing", level: "1", title: "Best time to dispute", run: (i, inv) => {
    const s = one.stopping(inv, stateOf(i), i.open, i.today, i.debitDate);
    if (!s) return need("Nothing is in dispute on this bill.");
    if (!s.solution) return ok({ horizon: s.horizon }, "The deadline that was entered has passed.", true);
    return ok({ now: s.solution.now, worth: s.solution.worth, values: s.solution.values, horizon: s.horizon, assumed: s.model, plan: s.plan }, `On assumed odds, the model suggests: ${s.solution.now.toLowerCase()} (worth about ${money(inv, s.solution.worth)} of ${money(inv, s.model.claim)}).`);
  } },
  { id: "fee-loops", level: "1", title: "Fees that charge each other", run: (i, inv) => {
    const h = one.ledgerShape(inv, stateOf(i));
    if (!h) return need(`No fee lines in ${inv.currency}.`);
    const loops = h.hodge.loopShare > 0.01;
    return ok({ loopShare: h.hodge.loopShare, energy: h.hodge.energy }, loops ? "Some fees loop back between vendors." : "Fees run one way.", loops);
  } },
  { id: "distance", level: "1", title: "How far this bill is from usual", run: (i, inv) => {
    const g = one.geometry(inv, i.invoices);
    return g ? ok(g, `Fisher-Rao distance ${g.distance.toFixed(2)} from the usual total; larger is more surprising.`) : none(totals(i, inv), 3, "Needs 3 earlier bills.");
  } },
  { id: "history-shape", level: "1", title: "Shape of the billing history", run: (i, inv) => {
    const t = one.topology(inv, i.invoices, i.approvalLimit);
    if (t.split) return ok(t, `Bills adding to ${money(inv, t.split.total)} sit each under your approval limit.`, true);
    return t.shape ? ok(t, `${t.shape.clusters} group${t.shape.clusters === 1 ? "" : "s"} of similar bills, ${t.shape.loops} repeating cycle${t.shape.loops === 1 ? "" : "s"}.`) : need("Needs 5 bills.");
  } },

  // Level 2
  { id: "lead-lag", level: "2", title: "Which charge moves first?", run: (i, inv) => {
    const p = two.pathShape(inv, i.invoices);
    return p.area === null ? need("Needs 3 bills with changes in both base charges and fees.") : ok({ area: p.area }, p.area > 0 ? "Base charges tend to move first and fees follow." : p.area < 0 ? "Fees tend to move first." : "Neither moves first.");
  } },
  { id: "path", level: "2", title: "Month-to-month path comparison", run: (i, inv) => {
    const p = two.pathShape(inv, i.invoices).mmd;
    return p ? ok(p, p.unusual ? "The latest bills moved unlike earlier stretches." : "The latest bills moved like earlier stretches.", p.unusual) : need("Needs 6 earlier bills.");
  } },
  { id: "range", level: "2", title: "Expected range for this bill", run: (i, inv) => {
    const b = two.conformalBand(inv, i.invoices);
    return b ? ok(b, b.hi - b.lo < 0.005 ? `Earlier bills did not vary, so ${money(inv, b.lo)} exactly was expected${b.miss ? "; this bill differs" : ""}.` : `${b.miss ? "Outside" : "Inside"} the expected range of ${money(inv, b.lo)} to ${money(inv, b.hi)}.`, b.miss) : need("Not enough bills for a bounded range.");
  } },
  { id: "stress", level: "2", title: "Worst-case exposure per bill", run: (i, inv) => {
    const d = two.stressBound(inv, i.invoices);
    return d ? ok(d, `Worst case about ${money(inv, d.worst)} a bill above the usual ${money(inv, d.usual)}.`) : need("Needs 3 earlier bills.");
  } },
  { id: "leakage", level: "2", title: "Unexplained drift in line totals", run: (i, inv) => {
    const l = two.lineLeakage(inv, i.invoices);
    return l ? ok({ total: l.total, against: l.against, flows: l.flows, converged: l.bridge?.converged ?? false }, `${money(inv, l.total)} of change against ${l.against} is not explained by reshuffling between lines.`) : need("Needs an earlier bill.");
  } },
  { id: "recent-shift", level: "2", title: "Recent bills vs. earlier bills", run: (i, inv) => {
    const s = two.kernelShift(inv, stateOf(i));
    return s ? ok(s, s.p < 0.05 ? "Recent bills look different from earlier undisputed ones." : "Recent bills look like earlier ones.", s.p < 0.05) : need("Needs 8 bills, 5 of them undisputed.");
  } },
  { id: "sensitivity", level: "2", title: "How sensitive the total is to price changes", run: (i, inv) => {
    const g = two.sensitivity(inv, i.invoices);
    return g ? ok(g, `A 1% price change moves the amount over usual by about ${money(inv, g.risk.g[0] / 100)}.`) : need("Needs an earlier bill.");
  } },

  // Level 3
  { id: "standout-lines", level: "3", title: "Lines that stand out from the rest", run: (i, inv) => {
    const s = three.sparseSupport(inv, i.invoices);
    return s ? ok(s, s.entries.length ? `${cents(inv, s.cents)} sits above the usual pattern.` : "Nothing sits above the usual pattern.", s.entries.length > 0) : none(totals(i, inv), 4, "Needs 4 bills from this vendor.");
  } },
  { id: "fee-cascade", level: "3", title: "Do charges trigger more charges?", run: (i, inv) => {
    const h = three.feeCascade(inv, stateOf(i));
    return h.fit ? ok(h, h.fit.eta > 0.5 ? "Fees tend to arrive in clusters." : "Fees do not cluster much.", h.fit.eta > 0.5) : need(`Needs 5 fee or dispute events on 3 dates (${h.count} so far).`);
  } },
  { id: "tails", level: "3", title: "Do big charges arrive together?", run: (i, inv) => {
    const t = three.jointTail(inv, i.invoices);
    if (!t) return need("Needs 8 bills where at least 2 of base charges, fees and tax vary.");
    const together = t.top.gumbelLambdaU > 0.5;
    return ok(t, together ? `High ${t.top.a} and ${t.top.b} tend to come together.` : "High charges do not tend to come together.", together);
  } },
  { id: "price-creep", level: "3", title: "Estimated hidden price creep", run: (i, inv) => {
    const p = three.hiddenRate(inv, i.invoices);
    return p ? ok(p, p.last.jump > 0.5 ? `The price of “${p.line}” likely jumped on this bill.` : `No likely price jump on “${p.line}”.`, p.last.jump > 0.5) : need("Needs one priced line on 4 bills.");
  } },
  { id: "vendor-links", level: "3", title: "How tangled are the fees?", run: (i, inv) => {
    const g = three.vendorGraph(inv, i.invoices);
    return g?.out ? ok(g, g.out.conductance < 0.1 ? "A group of vendors shares wording and is cut off from the rest." : "No tight group of vendors.", g.out.conductance < 0.1) : need("Needs 2 vendors that share line wording.");
  } },
  { id: "vendor-response", level: "3", title: "Likely vendor response to a dispute", run: (i, inv) => {
    const g = three.disputeGame(inv, i.invoices, i.open, three.sparseSupport(inv, i.invoices)?.cents ?? 0);
    if (!g) return need("Nothing is in dispute on this bill.");
    return ok(g, !g.credible ? "On assumed costs, no demand is credible." : g.demandCents ? `On assumed costs, ask for ${cents(inv, g.demandCents)}.` : "On assumed costs, no settlement suits both sides.");
  } },

  // Level 4
  { id: "shared-pattern", level: "4", title: "Unusual patterns across lines", run: (i, inv) => {
    const s = four.billingSpectrum(inv, i.invoices);
    if (!s?.out) return need("Needs 6 month-to-month changes across 2 or more vendors.");
    return ok(s, s.out.spikes ? `${s.names.join(", ")} move together more than chance.` : "Vendors change independently of each other.", s.out.spikes > 0);
  } },
  { id: "fee-flow", level: "4", title: "Do base charges drive the fees?", run: (i, inv) => {
    const f = four.billingFlow(inv, i.invoices);
    return f.out ? ok(f, f.out.leader === "x" ? "Base charges help predict the next fees." : f.out.leader === "y" ? "Fees help predict the next base charge." : "Neither predicts the other.", f.out.leader === "x") : need(`Needs 10 bills from this vendor (${f.n} so far).`);
  } },
  { id: "price-drift", level: "4", title: "Is the unit price drifting?", run: (i, inv) => {
    const h = four.priceRoughness(inv, i.invoices);
    if (!h?.out) return h && h.n >= 16 ? flat(`The price of “${h.line}” has hardly moved, so there is no drift to measure.`) : need("Needs one priced line on 16 bills.");
    return ok(h, h.out.texture === "persistent" ? "Price moves tend to continue." : h.out.texture === "anti-persistent" ? "Price moves tend to reverse." : "Price moves look random.", h.out.texture === "persistent");
  } },
  { id: "next-action", level: "4", title: "Recommended next action", run: (i, inv) => {
    const c = four.holdPolicy(inv, stateOf(i), i.open, i.today);
    if (!c) return need("Nothing is in dispute on this bill.");
    if (c.expired) return ok(c, "Every deadline has passed.", true);
    return ok(c, `On assumed odds and costs: ${c.action.toLowerCase()} (worth ${cents(inv, c.value)} of ${cents(inv, c.claimCents)}).`, c.action !== "Hold");
  } },
  { id: "billing-pattern", level: "4", title: "Does this bill fit a known pattern?", run: (i, inv) => {
    const d = four.billingRegimes(inv, i.invoices);
    if (!d.out) return need(`Needs 6 earlier bills from this vendor (${d.n} so far).`);
    const odd = d.out.orphan! > 0.5;
    return ok(d, odd ? "This bill does not fit any usual pattern." : "This bill fits a usual pattern.", odd);
  } },
  { id: "worst-size", level: "4", title: "Worst-case size of an unusual bill", run: (i, inv) => {
    const t = four.tailDiscrepancy(inv, i.invoices);
    return t.tail ? ok(t, `This bill is ${t.over ? "above" : "within"} the 95% level of ${money(inv, t.tail.varCf)}.`, t.over) : none(totals(i, inv), 8, `Needs 8 earlier bills from this vendor (${t.n} so far).`);
  } },

  // Level 5
  { id: "usual-bill", level: "5", title: "What this vendor usually bills", run: (i, inv) => {
    const r = five.inference(inv, i.invoices);
    if (!r.boot) return need("Too few earlier bills to give a range.");
    const above = !!r.nig && r.current > r.nig.hi;
    const usual = r.boot.lo === r.boot.hi ? `The usual bill has held at ${cents(inv, r.boot.point)}.` : `The usual bill is between ${cents(inv, r.boot.lo)} and ${cents(inv, r.boot.hi)}.`;
    return ok(r, above ? `${usual} This one, ${cents(inv, r.current)}, is above what that leads one to expect.` : usual, above);
  } },
  // Level 6
  { id: "season", level: "6", title: "Season and usual ups and downs", run: (i, inv) => {
    const r = five.timeSeries(inv, i.invoices);
    if (!r.band) return need(`Needs 4 months of bills (${r.months} so far).`);
    const text = { above: "This month is higher than the season and usual swings explain.", below: "This month is lower than usual.", seasonal: "High, but usual for this time of year.", usual: "Within the usual ups and downs." }[r.band.shape];
    return ok(r, text, r.band.shape === "above");
  } },
  // Level 7
  { id: "unusual-lines", level: "7", title: "Unusual lines", run: (i, inv) => {
    const r = five.tailAndForensics(inv, i.invoices), flagged = r.lines.filter((l) => l.flagged).length;
    return r.lines.length ? ok(r, flagged ? `${flagged} line${flagged === 1 ? " is" : "s are"} unusual, allowing for testing several.` : "No line stands out.", flagged > 0) : need("No line has the 3 earlier amounts needed to test it.");
  } },
  // Level 8
  { id: "fee-creep", level: "8", title: "Are fees creeping up?", run: (i, inv) => {
    const r = five.regimeAndRecovery(inv, stateOf(i), i.open, i.today), g = r.regime, what = r.useFees ? "Fees" : "Bills";
    return g ? ok({ months: r.months, useFees: r.useFees, regime: g }, g.state === "fee-creep" ? `${what} have been creeping up.` : `No sustained creep in ${what.toLowerCase()}.`, g.state === "fee-creep") : need(`Needs 6 months of bills (${r.months} so far).`);
  } },
  { id: "dispute-value", level: "8", title: "What a dispute is worth", run: (i, inv) => {
    const v = five.regimeAndRecovery(inv, stateOf(i), i.open, i.today).value;
    if (!v) return need("Nothing is in dispute on this bill.");
    // Level 21: no win chance until enough cases have closed.
    const shown = readout(v.winMean, v.cases).state === "OK" ? v : { claimCents: v.claimCents, ev: v.ev, p10: v.p10, p50: v.p50, p90: v.p90, cases: v.cases, sims: v.sims, note: `No win percentage below ${MIN_RELIABLE} closed cases.` };
    return ok(shown, `Disputing ${cents(inv, v.claimCents)} is worth about ${cents(inv, v.ev)} on average, on assumed odds.`);
  } },

  // Levels 9 to 12
  { id: "forecast", level: "9", title: "Against what earlier bills pointed to", run: (i, inv) => {
    const a = levels(i, inv);
    if (!a.latest || a.bills < 3) return need(`Needs 3 bills from this vendor (${a.bills} so far).`);
    const text = said(i, inv, "above");
    return ok(a.latest, text ?? "Within the range earlier bills pointed to.", !!text);
  } },
  { id: "creep", level: "9", title: "Slow creep and level changes", run: (i, inv) => {
    const a = levels(i, inv);
    if (!a.drift) return need(`Needs 6 bills (${a.bills} so far).`);
    const text = [said(i, inv, "creep"), said(i, inv, "regime")].filter(Boolean).join(" ");
    return ok({ drift: a.drift, segments: a.segments }, text || "No sustained drift.", !!text);
  } },
  { id: "rare-size", level: "10", title: "How rare a bill this size is", run: (i, inv) => {
    const a = levels(i, inv);
    if (!a.tail) return need("Needs 10 unusually high bills, usually 40 or more bills in all.");
    const text = said(i, inv, "shock");
    return ok({ tail: a.tail, ratioBp: a.ratioBp, usualCents: a.usual }, text ?? "Not unusually large for your history.", !!text);
  } },
  { id: "change-split", level: "11", title: "Why the total changed", run: (i, inv) => {
    const s = levels(i, inv).split;
    return s ? ok(s, `${cents(inv, s.deltaCents)} change: ${cents(inv, s.rateCents)} from prices, ${cents(inv, s.usageCents)} from usage.`) : need("Needs an earlier bill from this vendor.");
  } },
  { id: "rounding-proof", level: "12", title: "Can rounding explain the total?", run: (i, inv) => {
    const p = levels(i, inv).proof;
    if (!p) return need("Needs readable lines.");
    const bad = p.verdict === "impossible";
    return ok(p, bad ? said(i, inv, "total")! : "The total follows from the printed quantities and prices.", bad);
  } },
  { id: "rise-odds", level: "12", title: "Chance of a price rise", run: (i, inv) => {
    const h = levels(i, inv).hazard;
    if (!h) return need("Needs 3 past price rises on flat-priced vendors.");
    if (readout(h.probability, h.n).state !== "OK") return need(`Too few price histories for a percentage (${h.n} of ${MIN_RELIABLE}).`);
    return ok(h, said(i, inv, "rise") ?? "No strong sign of a rise soon.", !!said(i, inv, "rise"));
  } },

  // Levels 13 to 15
  { id: "price-rules", level: "13", title: "Can your price rules produce this total?", run: (i, inv) => {
    const p = proofFor(inv, i.vendors.find((v) => v.id === inv.vendorId));
    if (!p) return need("No price rules to test against.");
    if (p.status === "undetermined" || p.status === "invalid") return need("These price rules cannot settle the question.");
    return ok(p, p.status === "unreachable" ? `No: ${money(inv, Math.abs(p.residualCents) / 100)} off the nearest amount your price rules allow.` : "Yes, your price rules produce this amount.", p.status === "unreachable");
  } },
  { id: "composition", level: "14", title: "Did the make-up of this bill change?", run: (i, inv) => {
    const d = statementDrift(inv, i.invoices);
    if (!d?.shift) return need("Needs an earlier bill with comparable lines.");
    const moved = d.shift.shifted || d.diff.renamed.length > 0;
    return ok({ shift: d.shift, diff: d.diff, against: d.previous.date }, d.shift.shifted ? "Money is split differently from the previous bill." : d.diff.renamed.length ? "Some lines were renamed." : "Money is split much as before.", moved);
  } },
  { id: "where-to-dispute", level: "15", title: "Where to take a dispute", run: (i, inv) => {
    const rec = i.recovery.find((r) => r.invoiceId === inv.id && r.status !== "dismissed" && r.status !== "recovered");
    const ranked = rankChannels(toCents(rec ? rec.amount : invoiceExposure(i.open, inv.total).toFixed(2)));
    if (!ranked.length) return need("Nothing is in dispute on this bill.");
    // The assumed success rates stay out of the proof: they are not measured on any outcomes.
    return ok(ranked.map((r) => ({ label: r.label, expectedCents: r.expectedCents, costCents: r.frictionCents, netCents: r.netCents })), ranked[0].netCents > 0 ? `Start with ${ranked[0].label.toLowerCase()}, on assumed odds.` : "Not worth your time on these assumptions.");
  } },

  // Levels 16 to 18
  { id: "rhythm", level: "16", title: "Billing rhythm", run: (i, inv) => {
    const c = sixteen.cadenceRead(inv, i.invoices), cy = c.cycle;
    if (!cy) return need(`Needs bills on 5 different dates (${c.n} so far).`);
    const extra = c.extras.filter((e) => e.id === inv.id || e.otherId === inv.id);
    return ok({ cycle: cy, extras: extra, peak: c.peak, spikes: c.spikes }, extra.length ? "This bill came off the usual cycle." : cy.kind === "irregular" ? "No regular billing rhythm." : `Billed on a ${cy.kind} rhythm, about ${cy.perYear} a year.`, extra.length > 0);
  } },
  { id: "double-or-split", level: "17", title: "Other billing names and split charges", run: (i, inv) => {
    const a = sixteen.aliasRead(inv, i.invoices, i.dupDays), found = a.duplicates.length + a.splits.length;
    return a.compared > 1 ? ok(a, found ? "Check this bill: it may be charged twice or split." : "No double or split charge found.", found > 0) : need("Needs another bill to compare with.");
  } },
  { id: "digits", level: "18", title: "Amount digit patterns", run: (i, inv) => {
    const d = sixteen.digitRead(inv, i.invoices), screens = [d.firstTwo, d.lastDigit, d.cents].flatMap((s) => (s ? [s] : []));
    if (!screens.some((s) => s.status === "testable")) return need(`Too few amounts to judge (${d.firstTwo.n} in ${inv.currency}).`);
    const flagged = screens.some((s) => s.flag);
    return ok(d, flagged ? "Amounts cluster in an unusual way. This alone proves nothing." : "Nothing unusual in the digit patterns.", flagged);
  } },
];
