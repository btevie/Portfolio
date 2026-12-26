import { fromMinor, toMinor } from "../engine/minor";

/**
 * "Quant & Audit Controls": the knobs behind how strictly the checks judge a bill.
 *
 * Stored per workspace inside `settings.quant` (so it persists, is backed up and exported with everything else). Every figure that
 * touches money is an integer count of the bill's minor units (cents); percentages are kept as whole basis points once resolved, so
 * the same settings give the same findings on every machine. Nothing here is read from the network.
 */

export const PRESETS = ["strict", "balanced", "relaxed"] as const;
export type QuantPreset = (typeof PRESETS)[number];

/** The advanced detectors, each one a separate statistical or forensic module that can be switched off. */
export const DETECTORS = [
  { id: "zscore", label: "Spread check (σ)", about: "Flags a bill far above the vendor's usual spread, using mean and standard deviation." },
  { id: "mad", label: "Robust outlier (median / MAD)", about: "Like the spread check but ignores past spikes, so one odd bill does not hide the next." },
  { id: "cusum", label: "Change-point (CUSUM)", about: "Notices a step change that stays, even when each single bill looks small." },
  { id: "trend", label: "Slow price creep (Theil–Sen)", about: "Finds a steady upward drift over many bills, with no single jump." },
  { id: "forecast", label: "Forecast band", about: "Compares the bill with where the vendor's own trend predicted it would land." },
  { id: "holt", label: "Seasonal smoothing (Holt)", about: "Learns seasonal swings for usage-based vendors so normal peaks are not flagged." },
  { id: "inflation", label: "Inflation index", about: "Separates ordinary inflation from a real price rise." },
  { id: "staircase", label: "Staircase pattern", about: "Spots repeated small increases that add up." },
  { id: "unitDecomp", label: "Hidden unit-rate rise", about: "Catches a higher unit price hidden behind a changed quantity." },
  { id: "shrinkflation", label: "Shrinkflation", about: "Same price for a smaller pack or smaller allowance." },
  { id: "roundingBias", label: "Rounding bias", about: "Rounding that always lands in the vendor's favour." },
  { id: "subsetSum", label: "Subset-sum reconciliation", about: "Looks for lines that explain an unexplained difference in the total." },
  { id: "paymentGuard", label: "Payment guard", about: "Changed bank details, payee names and payment instructions." },
  { id: "paymentArbitrage", label: "Payment-timing check", about: "Early-payment discounts and late-fee timing that work against you." },
  { id: "novelty", label: "Unfamiliar wording", about: "Line descriptions this vendor has never used before." },
  { id: "vendorGraph", label: "Vendor graph", about: "Links between vendors that share details, so split billing stands out." },
  { id: "tactics", label: "Vendor tactics", about: "Surcharges, add-ons, tier jumps, proration, trial-to-annual, post-cancellation charges and similar." },
] as const;
export type DetectorId = (typeof DETECTORS)[number]["id"];

/** The Level 1 to 8 analysis panels shown inside "Audit proof". They only explain a bill; they never create a finding. */
export const PANELS = [
  { id: "l1", label: "Level 1: wealth, drift and topology", about: "E-value wealth, information geometry, optimal stopping, optimal transport, persistent homology and the Hodge ledger." },
  { id: "l2", label: "Level 2: shape, leakage and stress", about: "Path signatures, kernel shift, conformal bands, Wasserstein stress, Schrödinger bridge and path Greeks." },
  { id: "l3", label: "Level 3: tails, hidden rates and games", about: "Joint tail risk, Hawkes hidden rate, particle filter, sparse support, vendor graph and the dispute game." },
  { id: "l4", label: "Level 4: spectrum, flow and control", about: "Random-matrix spectrum, transfer entropy, rough mean reversion, Dirichlet regimes, Stein discrepancy and hold-or-pay control." },
  { id: "l5", label: "Level 5: ranges and rank tests", about: "Bootstrap ranges, Mann-Whitney and Wilcoxon tests, and a Bayesian update of each vendor's usual charge." },
  { id: "l6", label: "Level 6: season and volatility", about: "Seasonal decomposition, EWMA and GARCH(1,1) bands, and forecast error scores." },
  { id: "l7", label: "Level 7: tail risk and digit laws", about: "Benford and repeated-fee checks, bill-shock Value-at-Risk across vendors and false discovery control." },
  { id: "l8", label: "Level 8: fee creep and dispute value", about: "A two-state fee-creep filter and the expected value of a dispute." },
] as const;
export type PanelId = (typeof PANELS)[number]["id"];

export interface Tolerance { /** Percent of the expected figure, 0 to 100, at most two decimals. */ pct: number; /** Fixed cap in minor units (cents). */ cap: number }

export interface QuantParams {
  /** Billed above what the numbers support. Allowed variance = the LOWER of `pct` of the expected figure or `cap`. */
  upper: Tolerance;
  /** Billed below what the numbers support. Same rule. */
  lower: Tolerance;
  /** Extra minor units forgiven on every rounded figure (line, tax, total). */
  slack: 0 | 1 | 2;
  /** Findings worth less than this many minor units are left out (0 = off). */
  floor: number;
  /** When a vendor shows a below-floor finding on this many bills in a row, show it anyway (0 = never). */
  repeatN: number;
  /** How many earlier bills form the rolling baseline (0 = all of them). */
  lookback: 0 | 6 | 12 | 24;
  /** Earlier bills needed before a statistical alert may fire. */
  minHistory: number;
  /** Modified z-score that counts as an outlier. */
  madK: number;
  /** 1 (calm) to 5 (jumpy): how quickly a slow creep is called. */
  creep: number;
  /** Days apart within which the same amount counts as a possible duplicate. */
  dupDays: number;
  duplicateWindow: boolean;
  cadenceShift: boolean;
  roundNumber: boolean;
  benford: boolean;
  detectors: Record<DetectorId, boolean>;
}

/** What one vendor or one category may change. Anything left out follows the workspace setting. */
export type QuantOverride = Partial<Pick<QuantParams, "upper" | "lower" | "slack" | "dupDays" | "creep">>;
export const OVERRIDE_KEYS = ["upper", "lower", "slack", "dupDays", "creep"] as const;

export interface QuantSettings {
  preset: QuantPreset | "custom";
  params: QuantParams;
  overrides: { vendors: Record<string, QuantOverride>; categories: Record<string, QuantOverride> };
  panels: Record<PanelId, boolean>;
}

export const BENFORD_MIN_LINES = 50;
export const MIN_HISTORY_FLOOR = 3;

const allDetectors = (off: DetectorId[] = []): Record<DetectorId, boolean> => Object.fromEntries(DETECTORS.map((d) => [d.id, !off.includes(d.id)])) as Record<DetectorId, boolean>;

export const PRESET_PARAMS: Record<QuantPreset, QuantParams> = {
  strict: { upper: { pct: 0, cap: 0 }, lower: { pct: 0, cap: 0 }, slack: 0, floor: 0, repeatN: 0, lookback: 0, minHistory: 3, madK: 2.5, creep: 4, dupDays: 10, duplicateWindow: true, cadenceShift: true, roundNumber: true, benford: true, detectors: allDetectors() },
  balanced: { upper: { pct: 1, cap: 1 }, lower: { pct: 1, cap: 1 }, slack: 0, floor: 0, repeatN: 3, lookback: 24, minHistory: 3, madK: 3.5, creep: 3, dupDays: 5, duplicateWindow: true, cadenceShift: true, roundNumber: true, benford: false, detectors: allDetectors() },
  relaxed: { upper: { pct: 2, cap: 5 }, lower: { pct: 2, cap: 5 }, slack: 1, floor: 100, repeatN: 3, lookback: 12, minHistory: 4, madK: 4, creep: 2, dupDays: 3, duplicateWindow: true, cadenceShift: true, roundNumber: false, benford: false, detectors: allDetectors(["novelty", "staircase", "roundingBias"]) },
};

export const PRESET_INFO: Record<QuantPreset, { label: string; desc: string }> = {
  strict: { label: "Strict", desc: "Anything that does not add up to the cent is flagged, and weaker statistical hints are shown too." },
  balanced: { label: "Balanced", desc: "One cent of rounding is forgiven. Recommended for most people." },
  relaxed: { label: "Relaxed", desc: "Small differences and thin statistical hints are left out, so only the clearer problems show." },
};

export const DEFAULT_PANELS: Record<PanelId, boolean> = { l1: true, l2: true, l3: true, l4: true, l5: true, l6: true, l7: true, l8: true };

export const defaultQuant = (): QuantSettings => structuredClone({ preset: "balanced" as const, params: PRESET_PARAMS.balanced, overrides: { vendors: {}, categories: {} }, panels: DEFAULT_PANELS });

/* ---------- strict validation ---------- */

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const int = (v: unknown, lo: number, hi: number, fallback: number) => (isNum(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : fallback);
const dec = (v: unknown, lo: number, hi: number, places: number, fallback: number) => (isNum(v) ? Math.min(hi, Math.max(lo, Number(v.toFixed(places)))) : fallback);
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const tolerance = (v: unknown, fb: Tolerance): Tolerance => (isObj(v) ? { pct: dec(v.pct, 0, 100, 2, fb.pct), cap: int(v.cap, 0, 1_000_000, fb.cap) } : fb);
const LOOKBACKS = [0, 6, 12, 24] as const;
const pick = <T extends number>(v: unknown, list: readonly T[], fb: T): T => (list.find((x) => x === v) ?? fb);

function cleanOverride(v: unknown): QuantOverride {
  if (!isObj(v)) return {};
  const out: QuantOverride = {};
  if (isObj(v.upper)) out.upper = tolerance(v.upper, PRESET_PARAMS.balanced.upper);
  if (isObj(v.lower)) out.lower = tolerance(v.lower, PRESET_PARAMS.balanced.lower);
  if (v.slack !== undefined) out.slack = pick(v.slack, [0, 1, 2] as const, 0);
  if (v.dupDays !== undefined) out.dupDays = int(v.dupDays, 1, 30, 5);
  if (v.creep !== undefined) out.creep = int(v.creep, 1, 5, 3);
  return out;
}

function cleanMap(v: unknown): Record<string, QuantOverride> {
  const out: Record<string, QuantOverride> = {};
  if (!isObj(v)) return out;
  for (const [k, o] of Object.entries(v).slice(0, 2000)) { if (k === "__proto__" || k.length > 200) continue; const c = cleanOverride(o); if (Object.keys(c).length) out[k] = c; }
  return out;
}

/** Anything stored, imported or typed becomes a valid settings object: out-of-range numbers are clamped, unknown keys dropped. */
export function normalizeQuant(raw: unknown): QuantSettings {
  const base = PRESET_PARAMS.balanced;
  if (!isObj(raw)) return defaultQuant();
  const p = isObj(raw.params) ? raw.params : {};
  const d = isObj(p.detectors) ? p.detectors : {};
  const panels = isObj(raw.panels) ? raw.panels : {};
  const preset = raw.preset === "custom" || (PRESETS as readonly unknown[]).includes(raw.preset) ? (raw.preset as QuantSettings["preset"]) : "balanced";
  const lookback = pick(p.lookback, LOOKBACKS, base.lookback);
  const minHistory = int(p.minHistory, MIN_HISTORY_FLOOR, 60, base.minHistory);
  return {
    preset,
    params: {
      upper: tolerance(p.upper, base.upper), lower: tolerance(p.lower, base.lower),
      slack: pick(p.slack, [0, 1, 2] as const, base.slack),
      floor: int(p.floor, 0, 1_000_000, base.floor), repeatN: p.repeatN === 0 ? 0 : int(p.repeatN, 2, 12, base.repeatN),
      lookback, minHistory: lookback > 0 ? Math.min(minHistory, lookback) : minHistory, // a window shorter than the minimum would silence every statistical alert
      madK: dec(p.madK, 2, 4, 1, base.madK), creep: int(p.creep, 1, 5, base.creep), dupDays: int(p.dupDays, 1, 30, base.dupDays),
      duplicateWindow: bool(p.duplicateWindow, base.duplicateWindow), cadenceShift: bool(p.cadenceShift, base.cadenceShift),
      roundNumber: bool(p.roundNumber, base.roundNumber), benford: bool(p.benford, base.benford),
      detectors: Object.fromEntries(DETECTORS.map((x) => [x.id, bool(d[x.id], true)])) as Record<DetectorId, boolean>,
    },
    overrides: { vendors: cleanMap(isObj(raw.overrides) ? raw.overrides.vendors : undefined), categories: cleanMap(isObj(raw.overrides) ? raw.overrides.categories : undefined) },
    panels: Object.fromEntries(PANELS.map((x) => [x.id, bool(panels[x.id], true)])) as Record<PanelId, boolean>,
  };
}

/** Rules for typed numbers. Anything outside them is refused with a plain sentence, never clamped silently in the form. */
export const FIELD_RULES = {
  pct: { lo: 0, hi: 100, places: 2, what: "a percentage" },
  cents: { lo: 0, hi: 1_000_000, places: 0, what: "a whole number of cents" },
  minHistory: { lo: MIN_HISTORY_FLOOR, hi: 60, places: 0, what: "a whole number of bills" },
  dupDays: { lo: 1, hi: 30, places: 0, what: "a whole number of days" },
  repeatN: { lo: 2, hi: 12, places: 0, what: "a whole number of bills" },
} as const;
export type FieldKind = keyof typeof FIELD_RULES;

/** Why a typed value is not accepted, or null when it is fine. Negative numbers, fractions of a cent and out-of-range values are all refused. */
export function checkNumber(text: string, kind: FieldKind): string | null {
  const r = FIELD_RULES[kind], t = text.trim();
  if (t === "") return `Enter ${r.what}.`;
  if (!/^-?\d+(\.\d+)?$/.test(t)) return `Use digits only: ${r.what}.`;
  const n = Number(t);
  if (n < 0) return "This cannot be negative.";
  if (r.places === 0 ? !Number.isInteger(n) : !new RegExp(`^\\d+(\\.\\d{1,${r.places}})?$`).test(t)) return r.places === 0 ? "Use a whole number." : `Use at most ${r.places} decimals.`;
  if (n < r.lo) return `Use ${r.lo} or more.`;
  if (n > r.hi) return `Use ${r.hi} or less.`;
  return null;
}

/* ---------- resolving for one bill ---------- */

/** The numbers the audit engine uses: integers only. */
export interface QuantResolved {
  upper: { pctBp: number; capMinor: number };
  lower: { pctBp: number; capMinor: number };
  slackMinor: number; floorMinor: number; repeatN: number; lookback: number; minHistory: number;
  madK: number; creep: number; dupDays: number;
  duplicateWindow: boolean; cadenceShift: boolean; roundNumber: boolean; benford: boolean;
  detectors: Record<DetectorId, boolean>;
}

const toResolved = (p: QuantParams): QuantResolved => ({
  upper: { pctBp: Math.round(p.upper.pct * 100), capMinor: p.upper.cap }, lower: { pctBp: Math.round(p.lower.pct * 100), capMinor: p.lower.cap },
  slackMinor: p.slack, floorMinor: p.floor, repeatN: p.repeatN, lookback: p.lookback, minHistory: p.minHistory,
  madK: p.madK, creep: p.creep, dupDays: p.dupDays, duplicateWindow: p.duplicateWindow, cadenceShift: p.cadenceShift, roundNumber: p.roundNumber, benford: p.benford, detectors: { ...p.detectors },
});

export const BALANCED_RESOLVED: QuantResolved = toResolved(PRESET_PARAMS.balanced);

export type RuleSource = "vendor" | "category" | "global";

/** Where a vendor's rules come from: its own override, its category's, or the workspace setting. */
export function ruleSource(q: QuantSettings | undefined, vendorId: string | undefined, category: string | undefined): RuleSource {
  if (vendorId && q?.overrides.vendors[vendorId] && Object.keys(q.overrides.vendors[vendorId]).length) return "vendor";
  if (category && q?.overrides.categories[category] && Object.keys(q.overrides.categories[category]).length) return "category";
  return "global";
}

/** Settings → engine numbers for one vendor. The vendor's override beats the category's, which beats the workspace setting. */
export function resolveQuant(raw: unknown, who: { vendorId?: string; category?: string } = {}): QuantResolved {
  const q = normalizeQuant(raw);
  const params: QuantParams = { ...q.params };
  for (const o of [who.category ? q.overrides.categories[who.category] : undefined, who.vendorId ? q.overrides.vendors[who.vendorId] : undefined]) if (o) Object.assign(params, o);
  return toResolved(params);
}

/* ---------- integer minor-unit tolerance ---------- */

/**
 * Largest difference, in minor units, that is forgiven for an expected figure: the LOWER of `pctBp` of it or `capMinor`, plus the rounding
 * slack. BigInt end to end, rounded down, so the same bill always gets the same answer.
 */
export function allowanceMinor(expected: string, currency: string, t: { pctBp: number; capMinor: number }, slackMinor: number): bigint {
  const e = toMinor(expected, currency), abs = e < BigInt(0) ? -e : e;
  const byPct = (abs * BigInt(t.pctBp)) / BigInt(10_000), cap = BigInt(t.capMinor);
  return (byPct < cap ? byPct : cap) + BigInt(slackMinor);
}

/** The same allowance as a decimal string in the currency's own units, ready for the engine's Decimal comparisons. */
export const allowanceAmount = (expected: string, currency: string, t: { pctBp: number; capMinor: number }, slackMinor: number): string =>
  fromMinor(allowanceMinor(expected, currency, t, slackMinor), currency);

/** Short, human summary of a tolerance for the form and vendor page. */
export const describeTolerance = (t: Tolerance): string => (t.pct === 0 && t.cap === 0 ? "exact to the cent" : `lower of ${t.pct}% or ${t.cap} cent${t.cap === 1 ? "" : "s"}`);

/** The resolved controls of a config. Hand-built configs (older callers, tests) without them get Balanced. */
export const quantOf = (config: { quant?: QuantResolved }): QuantResolved => config.quant ?? BALANCED_RESOLVED;
