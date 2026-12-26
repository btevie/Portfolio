import { fmtDate } from "./format";
import type { AuditFinding, Invoice } from "./types";

/** Findings that mean "the price went up": these are the ones where a cancellation letter can make sense. */
export const isPriceRise = (f: AuditFinding) => f.ruleId === "price_history" || f.ruleId === "contract_rate";

export type OpzegReason = "price_change" | "tacit_renewal";
export const OPZEG_LABEL: Record<OpzegReason, string> = { price_change: "Price was raised", tacit_renewal: "Contract renewed silently" };

/**
 * Drafts a Dutch cancellation letter (opzegbrief). A draft for the person to read, check and send themselves:
 * the legal basis depends on the contract and sector (telecom, energy, other), so it is worded as a request to
 * confirm, with blanks for anything Overbill cannot know. Not legal advice.
 */
export function draftOpzegbrief(inv: Invoice, finding: AuditFinding | undefined, senderName: string, reason: OpzegReason = "price_change", today = new Date()): { subject: string; body: string } {
  const subject = `Opzegging abonnement${reason === "price_change" ? " wegens prijswijziging" : ""} – klantnummer [klantnummer]`;
  const date = fmtDate(inv.date);
  const price = finding ? `Verwacht: ${finding.expected} · Gefactureerd: ${finding.actual} · Verschil: ${finding.difference}` : "";
  const grounds = reason === "price_change"
    ? [
      `Op factuur ${inv.number} van ${date} zie ik dat het tarief voor mijn abonnement is verhoogd${finding ? ` (${price})` : ""}.`,
      "Ik heb deze verhoging niet aangevraagd en niet geaccepteerd. Voor zover ik als consument contracteer, heb ik bij een eenzijdige wijziging van de overeenkomst in mijn nadeel mogelijk het recht om het contract zonder boete of opzegvergoeding op te zeggen.",
    ]
    : [
      `Mijn overeenkomst met een vaste looptijd is na afloop stilzwijgend verlengd (factuur ${inv.number} van ${date}).`,
      "Voor zover dit een consumentenabonnement is, is het na een stilzwijgende verlenging in beginsel op elk moment opzegbaar met een opzegtermijn van maximaal één maand.",
    ];
  const body = [
    `Geachte heer/mevrouw,`,
    "",
    `Hierbij zeg ik mijn abonnement bij ${inv.vendorName} op (klantnummer: [klantnummer], factuurnummer: ${inv.number}).`,
    "",
    ...grounds,
    "",
    reason === "price_change"
      ? "Ik verzoek u de overeenkomst per direct, althans per de eerst mogelijke datum, te beëindigen zonder kosten en dit schriftelijk te bevestigen."
      : "Ik verzoek u de overeenkomst te beëindigen per de eerst mogelijke datum (uiterlijk één maand na ontvangst van deze brief) en dit schriftelijk te bevestigen.",
    "Graag ontvang ik binnen 14 dagen een bevestiging met de einddatum en de eindafrekening. Stop vanaf die datum ook de automatische incasso.",
    "",
    "Met vriendelijke groet,",
    senderName,
    "[adres en woonplaats]",
    `${today.getDate()} ${["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"][today.getMonth()]} ${today.getFullYear()}`,
  ].join("\n");
  return { subject, body };
}

/** Formatted like the dispute drafts so it can sit in the same editor. */
export const opzegbriefText = (d: { subject: string; body: string }) => `Subject: ${d.subject}\n\n${d.body}`;
