/** Medical audit mode: plain data, integer minor units (cents) throughout, ISO dates. No floats, no network. */
export interface ProviderLine {
  id: string;
  description: string;
  /** CPT, HCPCS or a local code. */
  code?: string;
  /** Upper-case, e.g. ["59"], ["LT"]. */
  modifiers?: string[];
  serviceDate?: string;
  units: number;
  /** Billed amount for the whole line, minor units. */
  amountMinor: number;
  /** Minutes one unit stands for, on time-based lines (15 for a 15-minute therapy unit). */
  unitMinutes?: number;
}

export interface ProviderBill {
  currency: string;
  lines: ProviderLine[];
  /** What the statement asks you to pay now. */
  patientBalanceMinor?: number;
  /** Insurer payments the statement shows as credited. */
  insuranceCreditedMinor?: number;
  /** Contractual write-offs the statement shows as credited. */
  adjustmentsCreditedMinor?: number;
  admitDate?: string;
  dischargeDate?: string;
  /** Minutes of service actually documented per date (from your records), for the time-unit check. */
  documentedMinutes?: Record<string, number>;
  /** Free text of the bill, used only to recognise a summary statement. */
  text?: string;
  /** Write-offs the statement posts, one entry per posting, so split adjustments on one code can be added up. Minor units, positive. */
  adjustmentLines?: PostedAdjustment[];
}

/** One contractual adjustment as posted on a provider statement. */
export interface PostedAdjustment { id: string; code?: string; serviceDate?: string; amountMinor: number; label?: string }
/** One contractual adjustment line on an EOB; a single procedure code can carry several (for example network discount, then a multiple-procedure reduction). */
export interface EobAdjustment { id: string; code?: string; serviceDate?: string; amountMinor: number; reason?: string }

/** One claim adjustment reason code exactly as the EOB printed it. `group` and `code` are read from it when it has the usual shape (CO-45, PR-1). */
export interface ClaimReasonCode { raw: string; group?: "CO" | "PR" | "OA" | "PI" | "CR"; code?: string }
export interface EobLine {
  id: string; label: string; code?: string; serviceDate?: string; billedMinor: number; allowedMinor?: number; insurerPaidMinor: number; patientRespMinor: number;
  /** What the insurer did with the claim line, when the EOB says. */
  claimStatus?: "paid" | "denied" | "unprocessed" | "pending";
  /** The reason codes, kept as printed so nothing is lost when the EOB is read back or exported. */
  reasonCodes?: ClaimReasonCode[];
}
export interface Eob { lines: EobLine[]; /** Split contractual adjustment lines, when the EOB prints them apart from the line totals. */ adjustments?: EobAdjustment[]; /** Printed totals, when the EOB shows them; they are cross-checked against the lines. */ totals?: { patientRespMinor?: number; insurerPaidMinor?: number } }

export type MedicalFindingKind =
  | "balance_billing" | "uncredited_insurer_payment" | "patient_responsibility_mismatch" | "eob_inconsistent"
  | "duplicate_code" | "unit_inflation" | "unbundled_panel" | "unbundled_supply" | "time_unit_overrun" | "after_discharge" | "before_admission" | "room_days"
  | "cross_bill_duplicate" | "episode_balance_excess" | "estimate_exceeded" | "estimate_unlisted" | "partial_writeoff" | "denied_claim_charge" | "modifier_conflict" | "eob_mismatch";

export interface MedicalFinding {
  id: string;
  kind: MedicalFindingKind;
  title: string;
  /** Amount you can dispute, minor units. Zero for informational findings. */
  amountMinor: number;
  lineIds: string[];
  /** Per-line share of `amountMinor`, so overlapping findings on one line are counted once. Absent on statement-level findings. */
  lineAmounts?: Record<string, number>;
  /** One arithmetic step per entry, so a reader can redo the sum by hand. */
  proof: string[];
}

export interface PhiProfile { names?: string[]; birthDates?: string[]; ids?: string[] }
