import type { AuditFinding, Invoice } from "../types";
import { netOf, priorInvoices } from "./history";
import { D } from "./money";
import { confidencePct } from "./quant/score";
import type { AuditContext } from "./types";

/**
 * Per-vendor noise calibration and multiple-testing ranking. Pure and deterministic, and it only ranks: it never
 * hides a finding or changes an amount. Money stays in Decimal; logarithms are used only for the statistics.
 */
export interface Volatility { n: number; sigma: number; reliable: boolean }

/** Smallest month-to-month wobble we believe, so a perfectly flat vendor does not turn every cent into a huge z. */
export const SIGMA_FLOOR = 0.005;
/** Used when a vendor has too few bills to measure: an 8 % wobble, wide enough not to cry wolf on three bills. */
export const SIGMA_PRIOR = 0.08;
const MIN_RETURNS = 3;

const med = (v: number[]): number => { const s = [...v].sort((a, b) => a - b); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const logRatio = (a: string, b: string): number | null => (D(a).gt(0) && D(b).gt(0) ? Math.log(D(b).div(D(a)).toNumber()) : null);

/** Robust volatility of a vendor's net bill (1.4826 × MAD of consecutive log changes), from the bills before `inv`. */
export function vendorVolatility(inv: Invoice, ctx: AuditContext): Volatility {
  const nets = priorInvoices(inv, ctx).filter((p) => !p.isCredit).map((p) => netOf(p).toFixed(2));
  const r: number[] = [];
  for (let i = 1; i < nets.length; i++) { const x = logRatio(nets[i - 1], nets[i]); if (x !== null) r.push(x); }
  if (r.length < MIN_RETURNS) return { n: r.length, sigma: SIGMA_PRIOR, reliable: false };
  const m = med(r), mad = med(r.map((x) => Math.abs(x - m)));
  return { n: r.length, sigma: Math.max(1.4826 * mad, SIGMA_FLOOR), reliable: true };
}

export interface DriftCalibration { z: number; sigma: number; reliable: boolean; pct: number; /** The percentage this vendor must exceed before it is unusual, never below the configured review threshold. */ thresholdPct: number }

/** How unusual this bill's net is against the vendor's own history, in units of the vendor's own volatility. */
export function priceDrift(inv: Invoice, ctx: AuditContext, k = 3): DriftCalibration | null {
  const prior = priorInvoices(inv, ctx).filter((p) => !p.isCredit).slice(-6).map((p) => netOf(p).toFixed(2));
  if (!prior.length) return null;
  const base = med(prior.map((x) => D(x).toNumber()));
  const now = netOf(inv).toFixed(2);
  if (!(base > 0) || !D(now).gt(0)) return null;
  const v = vendorVolatility(inv, ctx);
  const r = Math.log(D(now).div(D(base.toFixed(2))).toNumber());
  return { z: r / v.sigma, sigma: v.sigma, reliable: v.reliable, pct: (Math.exp(r) - 1) * 100, thresholdPct: Math.max(ctx.config.thresholds.review, (Math.exp(k * v.sigma) - 1) * 100) };
}

/** Two-sided normal tail probability (Abramowitz and Stegun 7.1.26 for erfc). */
export function twoSidedP(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erfc = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return Math.min(1, Math.max(0, erfc));
}

/** Benjamini-Hochberg q-values, in the input order. */
export function bhQ(p: number[]): number[] {
  const m = p.length;
  const order = p.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v || a.i - b.i);
  const q = new Array<number>(m).fill(1);
  let floor = 1;
  for (let j = m - 1; j >= 0; j--) { floor = Math.min(floor, (order[j].v * m) / (j + 1)); q[order[j].i] = Math.min(1, floor); }
  return q;
}

export type Tier = "error" | "signal" | "watch" | "noise";
export const TIER_LABEL: Record<Tier, string> = { error: "Likely error", signal: "Strong signal", watch: "Worth a look", noise: "Low signal" };
const TIER_ORDER: Record<Tier, number> = { error: 0, signal: 1, watch: 2, noise: 3 };
const SEV = { high: 0, medium: 1, low: 2 } as const;

export interface RankedFinding { finding: AuditFinding; tier: Tier; p: number | null; q: number | null; z: number | null; score: number }

/** Checks that are proven by the numbers on the bill alone. They are never tested statistically. */
const isHard = (f: AuditFinding) => f.classification === "LIKELY_ERROR" || ["arithmetic", "tax", "contract_rate"].includes(f.ruleId) || ((f.ruleId === "duplicate_invoice" || f.ruleId === "duplicate_line") && !f.id.includes(":tactic-"));
const isPriceStat = (f: AuditFinding) => /price_history|cusum|forecast|holt|inflation|drift|outlier/.test(f.id) && !f.id.includes(":tactic-");
const CONF_P = { high: 0.01, medium: 0.05, low: 0.2 } as const;

/**
 * Ranks one invoice's findings. Hard errors come first. The rest are tested together: price-drift findings by how far the bill
 * sits from the vendor's own normal (so a volatile vendor needs a bigger jump), the others by their stated confidence. The
 * Benjamini-Hochberg q-value then keeps a long list of weak observations from looking as strong as one solid one.
 */
export function rankFindings(findings: AuditFinding[], inv: Invoice, ctx: AuditContext): RankedFinding[] {
  const live = findings.filter((f) => !f.informational);
  const soft = live.filter((f) => !isHard(f));
  const drift = soft.some(isPriceStat) ? priceDrift(inv, ctx) : null;
  const ps = soft.map((f) => (isPriceStat(f) && drift ? twoSidedP(drift.z) : CONF_P[f.confidence]));
  const qs = bhQ(ps);
  const info = findings.filter((f) => f.informational);
  const rows: RankedFinding[] = [
    ...live.filter(isHard).map((f) => ({ finding: f, tier: "error" as Tier, p: null, q: null, z: null, score: confidencePct(f) / 100 })),
    ...soft.map((f, i): RankedFinding => {
      const q = qs[i], tier: Tier = q <= 0.05 ? "signal" : q <= 0.25 ? "watch" : "noise";
      return { finding: f, tier, p: ps[i], q, z: isPriceStat(f) && drift ? drift.z : null, score: (1 - q) * (confidencePct(f) / 100) };
    }),
    ...info.map((f) => ({ finding: f, tier: "noise" as Tier, p: null, q: null, z: null, score: 0 })),
  ];
  return rows.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || SEV[a.finding.severity] - SEV[b.finding.severity] || b.score - a.score || D(b.finding.amountAtRisk).cmp(D(a.finding.amountAtRisk)) || a.finding.id.localeCompare(b.finding.id));
}
