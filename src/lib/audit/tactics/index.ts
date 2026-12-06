import type { AuditFinding, Invoice } from "../../types";
import type { AuditContext } from "../types";
import { adversarialFindings } from "./adversarial";
import { cadenceFindings } from "./cadence";
import { rateFindings } from "./rates";
import { regimeFindings } from "./regime";
import { structuralFindings } from "./structural";

/** Vendor-tactic detectors: surcharges, add-ons, tier jumps, shortfalls; overlapping and shortened cycles, late fees, double records; unit-rate creep, proration, tax, credits, post-cancellation and promo rates; trial-to-annual lump sums, salami slicing, illusory "was" prices and credits, backwards invoice numbers; currency, billing-day, fee and pricing-model regime shifts. */
export function tacticFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  return [...structuralFindings(inv, ctx), ...cadenceFindings(inv, ctx), ...rateFindings(inv, ctx), ...adversarialFindings(inv, ctx), ...regimeFindings(inv, ctx)];
}
