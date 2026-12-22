import { deepFreeze } from "../freeze";
import { BALANCED_RESOLVED, type QuantResolved } from "./quant-config";
import type {
  AuditFinding, Classification, ContractRate, ISODate, Invoice, MedicalBill, RuleId, Sensitivity, Vendor,
} from "../types";

export interface AuditConfig {
  /** Percent thresholds for price increases against the baseline. */
  thresholds: { info: number; review: number; high: number };
  /** Multiplier applied to thresholds for usage-based vendors. */
  variableMultiplier: number;
  /** Multiplier from the user's sensitivity preference (strict < 1 < relaxed). */
  sensitivityScale: number;
  /** Absolute rounding tolerance (decimal string, in currency units). */
  roundingTolerance: string;
  /** Minimum prior invoices before a baseline is considered reliable. */
  minHistory: number;
  disabledRules: RuleId[];
  /** Quant & Audit Controls resolved for this vendor: integer tolerances, windows and detector switches. */
  quant: QuantResolved;
}

export interface AuditContext {
  today: ISODate;
  /** Every other invoice the user has (any vendor). The invoice under audit may be included; it is ignored. */
  invoices: Invoice[];
  contractRates: ContractRate[];
  vendor?: Vendor;
  /** What the person recorded about this bill, when it is medical (insurer statement lines and the like). */
  medical?: MedicalBill;
  config: AuditConfig;
  /**
   * How earlier invoices count as price history. Duplicate and fee checks still see every invoice; only the baselines
   * (previous, averages, MAD, CUSUM, forecasts) use this: invoices in `exclude` are left out, and `adjusted` replaces an
   * invoice by a copy net of credit notes issued against it.
   */
  baseline?: BaselinePolicy;
}

export interface BaselinePolicy {
  exclude: ReadonlySet<string>;
  adjusted: ReadonlyMap<string, Invoice>;
}

export interface HistoricalComparison {
  sampleSize: number;
  reliable: boolean;
  /** Net (subtotal − discounts) of the invoice under audit. */
  current: string;
  previous: string | null;
  average: string | null;
  avg3m: string | null;
  avg6m: string | null;
  /** The baseline the difference is measured against, and why. */
  baselineLabel: string;
  baseline: string | null;
  absDiff: string | null;
  pctDiff: string | null;
  /** Set when earlier bills were restated for this bill's number of days before comparing. */
  periodNote?: string;
}

export interface AuditResult {
  invoiceId: string;
  classification: Classification;
  findings: AuditFinding[];
  comparison: HistoricalComparison;
  rulesRun: RuleId[];
  /** SUMMARY_ONLY: a total without line items, so line-level checks were skipped. */
  inputDetail?: import("./input-detail").InputDetail;
}

export type Rule = (invoice: Invoice, ctx: AuditContext) => AuditFinding[];

export const SENSITIVITY_SCALE: Record<Sensitivity, number> = { relaxed: 1.5, balanced: 1, strict: 0.6 };

export const DEFAULT_CONFIG: AuditConfig = deepFreeze({
  thresholds: { info: 5, review: 10, high: 20 },
  variableMultiplier: 3,
  sensitivityScale: 1,
  roundingTolerance: "0.01",
  minHistory: 2,
  disabledRules: [],
  quant: BALANCED_RESOLVED,
});
