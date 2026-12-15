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
}

export interface EobLine { id: string; label: string; code?: string; serviceDate?: string; billedMinor: number; allowedMinor?: number; insurerPaidMinor: number; patientRespMinor: number }
export interface Eob { lines: EobLine[]; /** Printed totals, when the EOB shows them; they are cross-checked against the lines. */ totals?: { patientRespMinor?: number; insurerPaidMinor?: number } }

export type MedicalFindingKind =
  | "balance_billing" | "uncredited_insurer_payment" | "patient_responsibility_mismatch" | "eob_inconsistent"
  | "duplicate_code" | "unit_inflation" | "unbundled_panel" | "unbundled_supply" | "time_unit_overrun" | "after_discharge" | "before_admission";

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
