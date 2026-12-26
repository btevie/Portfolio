/**
 * How sure is each finding, and of what kind? Every finding gets a label saying whether it is a fact checked against the bill itself
 * (arithmetic, a duplicate, a rate the contract fixes) or a statistical signal (this bill sits unusually far from the vendor's own
 * history), and a statistical one carries its effect size, an interval around it, a p-value and a false-discovery q-value that takes
 * the other checks on the same bill into account. With too few earlier bills it says so instead of showing a confident-looking number.
 * Nothing here changes a finding or its amount: it only describes how much to trust it.
 */
import type { AuditFinding, Invoice } from "../types";
import { netOf, priorInvoices } from "../audit/history";
import { D } from "../audit/money";
import type { AuditContext } from "../audit/types";
import { benjaminiHochberg, bootstrapCI, mad, median, seedOf, twoSidedP, type Interval } from "./stats-core";

export type Nature = "deterministic" | "statistical";
export type Verdict = "proven" | "supported" | "weak" | "insufficient_data" | "hint";

export interface Evidence {
  nature: Nature;
  verdict: Verdict;
  /** Number of earlier bills the comparison rests on (0 for a fact). */
  n: number;
  p?: number;
  /** False-discovery rate among the statistical findings on this bill. */
  q?: number;
  /** How far this bill's net sits above the vendor's usual, in percent. */
  effectPct?: number;
  /** Interval around effectPct, in percent. */
  ci?: Interval;
  /** One line a person can read. */
  summary: string;
  /** The working, step by step, for the "show the maths" view. */
  maths: string[];
}

export const MIN_HISTORY = 4;
const FACT_RULES = new Set(["arithmetic", "tax", "duplicate_invoice", "duplicate_line", "dates", "contract_rate"]);
const STAT_ID = /cusum-|ols-ci95|holt-|quant-|tfidf-novel|cpi-excess|cross-vendor|binomial-rounding|forensic-|pvm-tukey|dp-subbundle/;
const PRICE_ID = /cusum-|ols-ci95|holt-|quant-|forensic-zscore|cpi-excess|pvm-tukey/;

/** A contract rate, a total that does not add up or a bill seen twice is checked against the document; everything else compares with history. */
export function natureOf(f: Pick<AuditFinding, "ruleId" | "id">): Nature {
  const body = f.id.slice(f.id.indexOf(":") + 1);
  if (STAT_ID.test(body)) return "statistical";
  if (f.ruleId === "price_history") return "statistical";
  return FACT_RULES.has(f.ruleId) || f.ruleId === "unexpected_fee" ? "deterministic" : "statistical";
}
const isPriceSignal = (f: AuditFinding) => f.ruleId === "price_history" ? !f.id.includes("forensic-benford") : PRICE_ID.test(f.id.slice(f.id.indexOf(":") + 1));

/** The statistics for one bill against its own history: z, effect size and interval for how far the net sits above the usual. */
export function billVersusHistory(inv: Invoice, ctx: AuditContext): { n: number; effectPct: number; ci: Interval | null; p: number; z: number; base: number; sigma: number } | null {
  const hist = priorInvoices(inv, ctx).filter((p) => !p.isCredit).map((p) => netOf(p).toNumber()).filter((v) => v > 0);
  const now = netOf(inv).toNumber();
  if (!(now > 0) || !hist.length) return null;
  const recent = hist.slice(-12), logs = recent.map(Math.log), base = median(recent);
  const sigma = Math.max(1.4826 * mad(logs), 0.01);
  const z = (Math.log(now) - Math.log(base)) / sigma;
  const baseCi = bootstrapCI(recent, median, { seed: seedOf(inv.id), minN: MIN_HISTORY });
  // The overcharge interval comes from the uncertainty in "the usual": a high usual makes the effect smaller, a low one larger.
  const ci = baseCi ? { lo: (now / baseCi.hi - 1) * 100, hi: (now / baseCi.lo - 1) * 100, level: baseCi.level } : null;
  return { n: recent.length, effectPct: (now / base - 1) * 100, ci, p: twoSidedP(z), z, base, sigma };
}

const fmt = (v: number) => `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;

export function describeEvidence(invoice: Invoice, ctx: AuditContext, findings: AuditFinding[]): Map<string, Evidence> {
  const out = new Map<string, Evidence>();
  const vs = billVersusHistory(invoice, ctx);
  const measurable: AuditFinding[] = [];
  for (const f of findings) {
    const nature = natureOf(f);
    if (f.informational) { out.set(f.id, { nature, verdict: "hint", n: 0, summary: "A limit of the document, not a problem with the bill.", maths: [] }); continue; }
    if (nature === "deterministic") {
      out.set(f.id, { nature, verdict: "proven", n: 0, summary: "Checked against the bill and its terms, not estimated.", maths: [`Rule: ${f.ruleId.replace(/_/g, " ")}`, `Expected ${f.expected}, found ${f.actual}, difference ${f.difference}.`] });
      continue;
    }
    if (!isPriceSignal(f)) { out.set(f.id, { nature, verdict: "hint", n: vs?.n ?? 0, summary: "A pattern worth a look. It is not a measured overcharge.", maths: ["Pattern signal; no effect size is claimed."] }); continue; }
    if (!vs || vs.n < MIN_HISTORY) { out.set(f.id, { nature, verdict: "insufficient_data", n: vs?.n ?? 0, summary: `Only ${vs?.n ?? 0} earlier bill${vs?.n === 1 ? "" : "s"} to compare with. At least ${MIN_HISTORY} are needed before this counts as a signal.`, maths: [`Earlier bills in the same currency: ${vs?.n ?? 0} (need ${MIN_HISTORY}).`] }); continue; }
    measurable.push(f);
  }
  // One test per bill-versus-history comparison, however many detectors noticed it: the detectors look at the same numbers, so they are not independent tests.
  if (measurable.length && vs) {
    const q = benjaminiHochberg([vs.p])[0];
    for (const f of measurable) {
      const verdict: Verdict = q <= 0.05 && vs.effectPct > 0 ? "supported" : "weak";
      const ciText = vs.ci ? `, 95% interval ${fmt(vs.ci.lo)} to ${fmt(vs.ci.hi)}` : "";
      out.set(f.id, {
        nature: "statistical", verdict, n: vs.n, p: vs.p, q, effectPct: vs.effectPct, ...(vs.ci ? { ci: vs.ci } : {}),
        summary: `${fmt(vs.effectPct)} against this vendor's usual${ciText}, from ${vs.n} earlier bills. ${verdict === "supported" ? "Unlikely to be ordinary wobble." : "Could still be ordinary wobble."}`,
        maths: [
          `Earlier bills used: ${vs.n} (same vendor, same currency, credits left out).`,
          `Usual (median net): ${vs.base.toFixed(2)}`,
          `Spread (1.4826 × MAD of log net): ${vs.sigma.toFixed(4)}`,
          `z = (ln(this net) − ln(usual)) ÷ spread = ${vs.z.toFixed(2)}`,
          `p = ${vs.p.toExponential(2)} (two-sided); q = ${q.toExponential(2)} after allowing for the other checks`,
          ...(vs.ci ? [`Interval from 1000 resamples of the earlier bills: ${fmt(vs.ci.lo)} to ${fmt(vs.ci.hi)}`] : []),
        ],
      });
    }
  }
  return out;
}

/** Amount at risk that rests on a fact, and the part that rests on a statistical signal, so a total never hides which is which. */
export function splitByNature(findings: AuditFinding[], ev: Map<string, Evidence>): { proven: string; statistical: string } {
  let proven = D(0), stat = D(0);
  for (const f of findings) {
    if (f.informational) continue;
    const e = ev.get(f.id);
    (e?.nature === "deterministic" ? (proven = proven.plus(D(f.amountAtRisk))) : (stat = stat.plus(D(f.amountAtRisk))));
  }
  return { proven: proven.toFixed(2), statistical: stat.toFixed(2) };
}
