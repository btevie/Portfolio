import { D } from "./audit/money";
import { invoiceExposure } from "./data/selectors";
import { amountOf } from "./proof";
import type { DisputeTone } from "./dispute-kit";
import type { AuditFinding, Currency, FindingDecision, Invoice } from "./types";

const DUTCH = /\b(factuur(?:nummer|datum)?|btw|totaal|subtotaal|vervaldatum|abonnement|servicekosten|vaste|verbruik|periodiek|behandeling|huur|levering)\b/i;

/** Whether the bill itself is in Dutch, so the note can start in the supplier's language. The person can always switch. */
export const looksDutch = (inv: Invoice): boolean => DUTCH.test([...inv.lineItems.map((l) => l.description), ...(inv.origin?.snippets ?? []).map((s) => s.text)].join("\n"));

const money = (v: string, currency: Currency) => new Intl.NumberFormat("nl-NL", { style: "currency", currency }).format(Number(v));
const day = (iso: string) => new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));

/** One finding in the supplier's words. Figures are only quoted when they are plain amounts, so no English slips into the letter. */
function point(f: AuditFinding, inv: Invoice): string {
  const a = amountOf(f.actual.split(" / ")[0]), e = amountOf(f.expected.split(" / ")[0]);
  const both = a && e ? { a: money(a.toFixed(2), inv.currency), e: money(e.toFixed(2), inv.currency) } : null;
  const item = /"([^"]+)"/.exec(f.title)?.[1];
  const about = item ? ` (“${item}”)` : "";
  const figures = (text: (x: { a: string; e: string }) => string) => (both ? ` ${text(both)}` : "");
  switch (f.ruleId) {
    case "arithmetic": return `De bedragen tellen niet op.${figures((x) => `Op de factuur staat ${x.a}, terwijl de optelling ${x.e} geeft.`)}`;
    case "tax": return `De btw lijkt niet te kloppen.${figures((x) => `Berekend is ${x.a}; ik kom uit op ${x.e}.`)}`;
    case "duplicate_line": return `Dezelfde post staat meer dan eens op de factuur${about}.`;
    case "duplicate_invoice": return "Deze factuur lijkt een herhaling van een eerdere factuur.";
    case "contract_rate": return `Het bedrag ligt boven wat is afgesproken${about}.${figures((x) => `Berekend: ${x.a}; afgesproken: ${x.e}.`)}`;
    case "price_history": return `De prijs is anders dan op eerdere facturen${about}.${figures((x) => `Nu ${x.a}, eerder ${x.e}.`)}`;
    case "unexpected_fee": return `Er staan kosten op die ik niet eerder heb gezien${about}.`;
    case "dates": return "De factuurdatum, vervaldatum of betaaltermijn lijkt niet te kloppen.";
    default: return `Deze post wil ik graag toegelicht zien${about}.`;
  }
}

/** The Dutch version of the dispute note. Nothing is sent: the person reads, edits and copies it. */
export function draftNoteNl(inv: Invoice, findings: AuditFinding[], decisions: Record<string, FindingDecision>, senderName: string, tone: DisputeTone = "friendly", request?: "explain" | "correct" | "refund"): string {
  const confirmed = findings.some((f) => decisions[f.id] === "confirmed");
  const total = invoiceExposure(findings, inv.total);
  return [
    `Onderwerp: ${tone === "final" ? "Laatste bericht over" : "Vraag over"} factuur ${inv.number}${inv.date ? ` van ${day(inv.date)}` : ""}`,
    "",
    `Beste ${inv.vendorName},`,
    "",
    `Bij het controleren van factuur ${inv.number} van ${money(inv.total, inv.currency)} viel mij het volgende op:`,
    "",
    ...findings.map((f, i) => `${i + 1}. ${point(f, inv)}`),
    "",
    ...(D(total).gt(0) ? [`Het gaat om maximaal ${money(D(total).toFixed(2), inv.currency)} inclusief btw.`, ""] : []),
    request === "refund" ? "Wilt u dit bedrag terugbetalen of als creditnota verrekenen?" : request === "correct" || (!request && confirmed) ? "Wilt u dit nakijken en waar nodig een gecorrigeerde factuur of creditnota sturen?" : "Kunt u laten weten of dit klopt, en zo niet een gecorrigeerde factuur sturen?",
    "Het betwiste bedrag houd ik aan tot ik van u heb gehoord.",
    ...(tone === "firm" ? ["", "Graag ontvang ik binnen 14 dagen een schriftelijke reactie met de afspraak of prijs waarop dit is gebaseerd."] : []),
    ...(tone === "final" ? ["", "Dit is mijn laatste bericht hierover. Zonder schriftelijke reactie of gecorrigeerde factuur binnen 7 dagen beschouw ik het bedrag als betwist en leg ik de kwestie zo nodig voor aan een geschilleninstantie."] : []),
    "",
    "Met vriendelijke groet,",
    senderName.trim() || "[Uw naam]",
  ].join("\n");
}
