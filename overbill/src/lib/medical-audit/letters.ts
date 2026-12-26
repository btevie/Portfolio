import { safeCsvCell } from "../csv-safe";
import { statementLevelMinor } from "./checks";
import { fmt } from "./money";
import { redactPhi } from "./phi";
import type { MedicalFinding, PhiProfile } from "./types";

export interface LetterContext {
  provider: string;
  currency: string;
  /** Free text the person adds (account number, dates). Never invented. */
  accountRef?: string;
  patientName?: string;
  /** ISO date the letter is written. */
  today: string;
  /** Mask PHI (default). Placeholders stand where the person fills in their own details before sending. */
  redact?: boolean;
  phi?: PhiProfile;
}

const who = (c: LetterContext) => (c.redact === false ? c : { ...c, patientName: undefined, accountRef: undefined });
const header = (c: LetterContext) => {
  const x = who(c);
  return [`Date: ${c.today}`, `To: ${c.provider}, Billing Department`, `Patient: ${x.patientName ?? "[PATIENT NAME]"}`, `Account number: ${x.accountRef ?? "[ACCOUNT NUMBER]"}`, `Date of birth: [DATE OF BIRTH]`].join("\n");
};
const finish = (text: string, c: LetterContext) => (c.redact === false ? text : redactPhi(text, { ...c.phi, names: [...(c.phi?.names ?? []), ...(c.patientName ? [c.patientName] : [])] }));

/** (a) Asks for a fully itemised bill. */
export function itemizedBillRequest(c: LetterContext): string {
  return finish([
    header(c), "", "Subject: Request for a fully itemized bill", "",
    "I am writing about the statement above, which shows charges as a summary. Please send me a fully itemized bill that lists, for every charge:",
    "  1. The date of service",
    "  2. The procedure or service code (CPT, HCPCS or revenue code) and any modifier",
    "  3. The diagnosis code (ICD-10) the service was billed under",
    "  4. The description, number of units and charge per line",
    "  5. Every insurance payment and contractual adjustment applied, with the date applied",
    "",
    "Please also confirm the amount currently due and place the account on hold while I review it, without sending it to collections.",
    "", "Thank you.", "[YOUR NAME]",
  ].join("\n"), c);
}

/** (b) Disputes specific findings with the exact sums behind each. */
export function medicalDisputeLetter(findings: MedicalFinding[], c: LetterContext): string {
  const f = (n: number) => fmt(n, c.currency);
  const disputed = findings.filter((x) => x.amountMinor > 0);
  const lines = disputed.flatMap((x, i) => [`${i + 1}. ${x.title} — ${f(x.amountMinor)}`, ...x.proof.map((p) => `     ${p}`)]);
  // Statement-level and line-level items can overlap, so each is listed with its own sum and no grand total is claimed.
  const stmt = statementLevelMinor(disputed);
  const perLine = new Map<string, number>();
  for (const x of disputed) for (const [id, a] of Object.entries(x.lineAmounts ?? {})) perLine.set(id, Math.max(perLine.get(id) ?? 0, a));
  const lineTotal = [...perLine.values()].reduce((a, b) => a + b, 0);
  return finish([
    header(c), "", "Subject: Dispute of charges and request for a corrected statement", "",
    "I have compared this bill with the line items and with my insurer's Explanation of Benefits. The charges below do not match. The figures are exact; each can be repeated from the lines shown.", "",
    ...lines, "",
    ...(lineTotal ? [`Itemized line charges disputed (each line counted once): ${f(lineTotal)}`] : []),
    ...(stmt ? [`Amounts asked beyond the Explanation of Benefits: ${f(stmt)}`] : []),
    "", "Please review these items, send a corrected statement or a written explanation, and hold the account (no collection activity or credit reporting) until this is resolved.",
    "", "Thank you.", "[YOUR NAME]",
  ].join("\n"), c);
}

/** Workpaper rows for an export. Free text is masked unless `redact` is false. */
export function medicalWorkpaperCsv(findings: MedicalFinding[], c: Pick<LetterContext, "currency" | "redact" | "phi">): string {
  const mask = (s: string) => (c.redact === false ? s : redactPhi(s, c.phi));
  const rows = [["id", "kind", "title", "amount", "proof"], ...findings.map((x) => [x.id, x.kind, mask(x.title), fmt(x.amountMinor, c.currency).split(" ")[0], mask(x.proof.join(" | "))])];
  return rows.map((r) => r.map(safeCsvCell).join(",")).join("\n");
}
