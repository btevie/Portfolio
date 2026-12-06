import { Decimal } from "../money";

export type Domain = "utility" | "telecom" | "medical" | "einvoice";

/** One deterministic finding from a domain engine. Money is whole cents so it can never drift. */
export interface DomainFinding {
  id: string;
  domain: Domain;
  code: string;
  severity: "low" | "medium" | "high";
  title: string;
  detail: string;
  expected: string;
  actual: string;
  /** Overcharge in cents (0 when the finding is a question or an error in the bill's own arithmetic that does not cost money). */
  atRiskCents: number;
  /** Same cause on other bills: the key the retroactive lookback scans for (a normalised line description). */
  recurrenceKey?: string;
}

export const toCents = (d: Decimal): number => d.times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
export const fromCents = (c: number): string => (c / 100).toFixed(2);
export const finding = (f: Omit<DomainFinding, "atRiskCents"> & { atRiskCents?: number }): DomainFinding => ({ atRiskCents: 0, ...f });
