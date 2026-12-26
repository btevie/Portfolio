import { quantOf } from "./quant-config";
import type { AuditFinding, Invoice } from "../types";
import { earlierSameVendor } from "./history";
import { chiSquareP, pText } from "../quant/stats-core";
import { D } from "./money";
import { BENFORD_MIN_LINES } from "./quant-config";
import { makeFinding } from "./rules/util";
import type { AuditContext } from "./types";

const EXPECTED = [0, 0.30103, 0.17609, 0.12494, 0.09691, 0.07918, 0.06695, 0.05799, 0.05115, 0.04576];
/** Chi-square critical value for 8 degrees of freedom at p = 0.05. */
const CRITICAL = 15.51;

/** First significant digit of an amount, counted from its integer minor units so there is no floating point in the digit itself. */
const firstDigit = (amount: string): number | null => { const s = D(amount).abs().times(100).toFixed(0).replace(/^0+/, ""); const d = Number(s[0]); return d >= 1 && d <= 9 ? d : null; };

/**
 * Benford's Law on this vendor's line amounts. Leading digits of naturally occurring amounts follow a known curve; invented or
 * padded figures often do not. It reads the vendor's whole history, not the rolling baseline window: a larger sample is the point. It is meaningless on a small sample, so it needs {@link BENFORD_MIN_LINES} line items or it stays silent.
 * A hint to look closer, never proof.
 */
export function benfordFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  if (!quantOf(ctx.config).benford) return [];
  const lines = [...earlierSameVendor(inv, ctx), inv].filter((i) => !i.isCredit).flatMap((i) => i.lineItems.map((l) => firstDigit(l.total)).filter((d): d is number => d !== null));
  if (lines.length < BENFORD_MIN_LINES) return [];
  const counts = new Array<number>(10).fill(0);
  for (const d of lines) counts[d]++;
  let chi = 0;
  for (let d = 1; d <= 9; d++) { const exp = EXPECTED[d] * lines.length; chi += (counts[d] - exp) ** 2 / exp; }
  if (chi <= CRITICAL) return [];
  const share = (d: number) => `${((counts[d] / lines.length) * 100).toFixed(0)}%`;
  return [makeFinding(inv, {
    ruleId: "price_history", key: "forensic-benford", classification: "REVIEW_NEEDED", severity: "low",
    title: `Line amounts from ${inv.vendorName} do not follow the usual digit pattern`,
    explanation: `Across ${lines.length} line items the first digits are spread differently from what natural amounts show (chi-square ${chi.toFixed(1)}, limit ${CRITICAL}, ${pText(chiSquareP(chi, 8))}). For example, ${share(1)} start with 1 where about 30% is normal.`,
    expected: "About 30% of amounts starting with 1, falling to 5% for 9", actual: `${share(1)} start with 1, ${share(9)} with 9`, difference: "—",
    evidence: [`${lines.length} line items from this vendor, including this invoice`, `Chi-square ${chi.toFixed(2)} against a limit of ${CRITICAL} (8 degrees of freedom, ${pText(chiSquareP(chi, 8))})`],
    confidence: "low", confidenceReason: "The digit pattern is a statistical hint. Fixed price lists and round plans also break it.",
    uncertainty: "Vendors with a small price list or flat plans legitimately produce uneven first digits.",
    recommendedAction: "Look at the largest and most round-looking lines and ask for the calculation behind them.",
    amountAtRisk: "0.00",
  })];
}
