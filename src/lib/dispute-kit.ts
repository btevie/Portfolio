import { filled } from "./evidence";
import { D, formatMoney } from "./audit/money";
import { vendorExplanation, withoutAdvice } from "./vendor-voice";
import { RULE_META } from "./audit/engine";
import { fmtDate } from "./format";
import { citationLines, citationsFor, type Citation, type CiteContext } from "./citations";
import { exhibitHtml, writer } from "./exhibit";
import { compareRow, comparisonTable } from "./dispute-table";
import { gateDispute, ledgerFacts, type DisputeGate } from "./grounding/ledger-gate";
import { draftWarning, prepareVerifier, verifyCitations, verifyDraft, type DraftCheck, type VerifiedRecord } from "./grounding/draft-verifier";
import type { AppState, AuditFinding, FindingDecision, Invoice, InvoiceLineItem } from "./types";

/**
 * A dispute kit for ONE finding: the message, the invoice and line it is about, the calculation, and the evidence.
 * Nothing here sends anything. Findings are anomalies: the wording stays hedged ("it appears that") until the user
 * has confirmed the finding themselves. All amounts are formatted in the invoice's own currency.
 */
export type DisputeRequest = "explain" | "correct" | "refund";

export const REQUEST_LABEL: Record<DisputeRequest, string> = {
  explain: "Explain this charge",
  correct: "Correct the invoice",
  refund: "Refund this amount",
};

/** What is usually the right ask for each kind of finding. The user can always pick another. */
export function defaultRequest(f: AuditFinding): DisputeRequest {
  switch (f.ruleId) {
    case "arithmetic": case "tax": case "duplicate_line": case "duplicate_invoice": return "correct";
    case "contract_rate": return D(f.amountAtRisk).gt(0) ? "refund" : "correct";
    case "unexpected_fee": return f.id.includes("ADDON_WEEE_DISPOSAL") || f.id.includes("ERR_PREMATURE_COLLECTION") ? "correct" : "explain";
    default: return "explain"; // price history, new fees, dates: first ask what it is
  }
}

/** "Refund this amount" only makes sense when the finding puts money at stake. */
export function availableRequests(f: AuditFinding): DisputeRequest[] {
  return D(f.amountAtRisk).gt(0) ? ["explain", "correct", "refund"] : ["explain", "correct"];
}

export interface KitLine { description: string; quantity: string; unitPrice: string; total: string; kind: "item" | "fee" }

/** The invoice lines a finding is about. Invoice-level findings (duplicates, subtotal, dates) have none. */
export function relatedLines(invoice: Invoice, f: AuditFinding): InvoiceLineItem[] {
  // Match the whole line id at the end of the finding id: "...-i-l1" must not also select "i-l10".
  const byId = invoice.lineItems.filter((l) => f.id.endsWith(`-${l.id}`) || f.id.endsWith(`:${l.id}`));
  if (byId.length) return byId;
  const text = `${f.title}\n${f.evidence.join("\n")}`;
  return invoice.lineItems.filter((l) => l.description.length >= 3 && text.includes(`"${l.description}"`));
}

export interface DisputeKit {
  request: DisputeRequest;
  subject: string;
  message: string;
  /** Invoice facts: label, value. */
  invoiceFacts: [string, string][];
  lines: KitLine[];
  /** The numbers behind the finding. */
  calculation: [string, string][];
  rule: string;
  why: string;
  uncertainty: string;
  evidence: string[];
  /** Where each figure can be checked: the line, date, agreed term and the sum to the cent. */
  citations: Citation[];
  /** Amount at stake including tax, formatted, or null when no money is implicated. */
  amountAtStake: string | null;
  confirmed: boolean;
  /** Every amount, date and code in `message` checked against the verified record. A failure is shown to the person, never hidden. */
  verification: DraftCheck;
  /** Sources that did not point at anything real in the records, so they are left out of the message. */
  droppedCitations: number;
}

/**
 * Everything a draft may state, taken only from the checked record: the invoice, the finding, the kit's own lines and calculation,
 * the sources and the rule text. Used on the generated message and again on whatever the person has edited it into.
 */
export function verifiedRecordFor(invoice: Invoice, f: AuditFinding, kit: Pick<DisputeKit, "lines" | "calculation" | "citations" | "evidence" | "why" | "uncertainty" | "invoiceFacts">, cite?: CiteContext): VerifiedRecord {
  const r = cite ?? {};
  return {
    corpus: [
      invoice.number, invoice.vendorName, invoice.date, invoice.dueDate, invoice.total, invoice.subtotal, invoice.taxAmount, invoice.discounts,
      ...invoice.lineItems.flatMap((l) => [l.description, l.quantity, l.unitPrice, l.total]),
      f.id, f.title, f.explanation, vendorExplanation(f), f.expected, f.actual, f.difference, f.amountAtRisk, ...f.evidence, f.uncertainty,
      ...kit.lines.flatMap((l) => [l.description, l.quantity, l.unitPrice, l.total]), ...kit.calculation.flat(), ...kit.invoiceFacts.flat(),
      ...kit.evidence, kit.why, ...citationLines(kit.citations), trapSpecificGuidance(f) ?? "",
      ...(r.contractRates ?? []).filter((x) => x.vendorId === invoice.vendorId).flatMap((x) => [x.match, x.unitPrice, x.unit, x.note ?? ""]),
      JSON.stringify(r.vendor?.contract ?? {}),
    ].filter((x): x is string => typeof x === "string"),
  };
}

function trapSpecificGuidance(f: AuditFinding): string | null {
  if (f.id.includes("nl-bik-staffel") || f.id.includes("nl-wki-cumulation")) {
    return "Under Dutch law (Besluit vergoeding voor buitengerechtelijke incassokosten, Art. 6:96 BW, and the Wet kwaliteit incassodiensten / WKI), collection fees are strictly capped by the statutory sliding scale, require a valid prior 14-dagenbrief, and are subject to cumulative installment caps.";
  }
  if (f.id.includes("cpi-excess")) {
    return "Under Dutch and EU commercial practice, standard annual indexation clauses follow official CBS CPI / EU HICP inflation rates rather than discretionary surcharges above inflation.";
  }
  if (f.id.includes("reverse-charge")) {
    return "If this is a business-to-business supply and we are VAT-registered in the EU, my understanding is that it should be invoiced at 0% VAT under the EU reverse-charge mechanism (BTW verlegd), with our VAT ID shown on the invoice.";
  }
  if (f.id.includes("nl-vat9")) {
    return "Under Dutch VAT rules (Tabel I Wet OB), food, non-alcoholic catering, books, and passenger transport generally qualify for the reduced 9% BTW rate rather than 21%.";
  }
  if (f.id.includes("ADDON_WEEE_DISPOSAL")) {
    return "Under EU WEEE (AEEA) regulations, retailers delivering a new appliance are required to take back the equivalent old appliance free of charge.";
  }
  if (f.id.includes("MED_UNBUNDLED_HYGIENE")) {
    return "Under Dutch NZa dental tariff regulations, standard hygiene and sterilization costs are already included in the fixed treatment codes.";
  }
  if (f.id.includes("ERR_PREMATURE_COLLECTION")) {
    return "Under the Dutch Collection Costs Act (WIK), a free 14-day payment reminder (14-dagenbrief) must be sent before collection fees can be charged.";
  }
  if (f.id.includes("ADDON_DEVICE_INS") || f.id.includes("ADDON_PAPER_BILL") || f.id.includes("ADDON_SAAS_UPSELL")) {
    return "If this add-on was not explicitly requested, please remove it from our subscription going forward.";
  }
  return null;
}

function requestSentence(request: DisputeRequest, invoice: Invoice, amount: string | null, confirmed: boolean): string {
  const paid = invoice.paymentStatus === "paid";
  const at = amount ? ` of ${amount}` : "";
  const hold = paid ? "" : ` I'll hold payment of the disputed amount until I hear back.`;
  switch (request) {
    case "explain":
      return `Could you please explain what this charge covers and where it is authorised in our agreement or terms? If it is correct, no action is needed.`;
    case "correct":
      return paid
        ? `${confirmed ? "Please" : "If this is a mistake, could you please"} issue a corrected invoice or a credit note${at}.`
        : `${confirmed ? "Please" : "If this is a mistake, could you please"} send a corrected invoice or a credit note${at}.${hold}`;
    case "refund":
      return paid
        ? `Could you please refund or credit${amount ? ` ${amount}` : " the difference"} ${confirmed ? "to me" : "if this charge is not correct"}? I have already paid this invoice, so please tell me how you would like to settle it.`
        : `Could you please credit${amount ? ` ${amount}` : " the difference"} against this invoice${confirmed ? "" : " if this charge is not correct"}?${hold}`;
  }
}

export type DisputeTone = "friendly" | "firm" | "final";
export const TONE_LABEL: Record<DisputeTone, string> = { friendly: "Friendly", firm: "Firm", final: "Final Notice" };
/** Days the vendor is given to answer, by tone. */
export const TONE_DAYS: Record<DisputeTone, number> = { friendly: 14, firm: 14, final: 7 };
export interface ToneOptions { tone: DisputeTone; /** The person says this bill was collected by SEPA direct debit. */ sepa?: boolean; /** Agreed rates, vendor terms and earlier bills, so the sources can name them. */ cite?: CiteContext }

/** Four to five short labelled lines: which invoice, how much is in question, what is asked, and by when. Plain text, nothing to sign in to. */
function referenceBlock(invoice: Invoice, request: DisputeRequest, amountAtStake: string | null, tone: DisputeTone, money: (v: string) => string): string[] {
  const rows: [string, string][] = [
    ["Invoice", `${invoice.number}, dated ${fmtDate(invoice.date)}, total ${money(invoice.total)}`],
    ...(amountAtStake ? [["Amount in question", `up to ${amountAtStake}`] as [string, string]] : []),
    ["What I ask", REQUEST_LABEL[request]],
    ...(tone !== "friendly" ? [["Reply within", `${TONE_DAYS[tone]} days`] as [string, string]] : []),
  ];
  return rows.map(([k, v]) => `${k}: ${v}`);
}

export function buildDisputeKit(invoice: Invoice, f: AuditFinding, decision: FindingDecision | undefined, senderName: string, request: DisputeRequest = defaultRequest(f), opts: ToneOptions = { tone: "friendly" }): DisputeKit {
  const confirmed = decision === "confirmed";
  const money = (v: string) => formatMoney(v, invoice.currency);
  const amountAtStake = D(f.amountAtRisk).gt(0) ? money(f.amountAtRisk) : null;
  const lines = relatedLines(invoice, f).map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: money(l.unitPrice), total: money(l.total), kind: l.kind }));
  const subject = `${opts.tone === "final" ? "Final notice: disputed" : confirmed ? "Query on" : "Clarification requested for"} invoice ${invoice.number} (${fmtDate(invoice.date)})`;
  const hasCompare = f.expected && f.actual && f.difference && f.difference !== "—";
  const legalNote = trapSpecificGuidance(f);
  const cited = verifyCitations(citationsFor(f, invoice, opts.cite), { lineIds: invoice.lineItems.map((l) => l.id), invoiceIds: (opts.cite?.invoices ?? []).map((i) => i.id), vendorId: invoice.vendorId, dates: [invoice.date, invoice.dueDate] });
  const citations = cited.valid;

  // Billed vs Expected vs Difference, in every tone: the figures are what make the note easy to act on.
  const rows = hasCompare ? [compareRow(f, invoice.currency, lines.length === 1 ? lines[0].description : undefined)] : [];
  const table = rows.length ? ["", ...comparisonTable(rows)] : [];
  const greeting = opts.tone === "final" ? `Dear ${invoice.vendorName},` : `Hello ${invoice.vendorName} team,`;
  const closing = opts.tone === "firm" ? ["", "Please confirm which agreed term or price supports this charge, and reply in writing within 14 days."]
    : opts.tone === "final" ? ["", `This is my final notice on this point. Unless I receive a written answer or a corrected invoice or credit note within ${TONE_DAYS.final} days, I will treat the amount above as disputed in full, keep withholding it, and take it further with my bank or the relevant consumer or complaints body.`,
      ...(opts.sepa && invoice.paymentStatus === "paid" ? ["", "This was collected by SEPA direct debit. I note that for an authorised SEPA Core direct debit I may ask my bank for a refund within 8 weeks of the debit date."] : [])]
    : [];

  const message = [
    `Subject: ${subject}`,
    "",
    greeting,
    "",
    ...(opts.tone === "friendly" ? ["I hope you are well.", ""] : []),
    // Reference block first: a billing team can find the invoice and the ask without reading the paragraph.
    ...referenceBlock(invoice, request, amountAtStake, opts.tone, money),
    "",
    `${lines.length === 1 ? `On the line "${lines[0].description}": ` : ""}${confirmed ? "Our records show" : "It appears that"}: ${vendorExplanation(f)}`,
    ...(legalNote ? ["", `For reference, my understanding of the rules (please correct me if I have this wrong): ${legalNote}`] : []),
    ...table,
    ...(amountAtStake ? ["", `The amount in question is up to ${amountAtStake} including tax.`] : []),
    ...(citations.length ? [`For reference: ${citationLines(citations).slice(0, 2).join("; ")}.`] : []),
    "",
    requestSentence(request, invoice, amountAtStake, confirmed),
    ...closing,
    "",
    "I'm happy to share my records.",
    "Thank you,",
    senderName.trim() || "[Your name]",
  ].join("\n");

  const parts = {
    lines, citations, evidence: filled(f.evidence), why: f.explanation, uncertainty: f.uncertainty,
    invoiceFacts: [
      ["Vendor", invoice.vendorName], ["Invoice number", invoice.number], ["Invoice date", fmtDate(invoice.date)], ["Due date", fmtDate(invoice.dueDate)],
      ["Invoice total", money(invoice.total)], ["Currency", invoice.currency],
    ].filter(([, v]) => v.trim() !== "") as [string, string][],
    calculation: [
      ["Should be", f.expected], ["Invoice says", f.actual], ["Difference", f.difference],
      ...(amountAtStake ? [["At stake (incl. tax)", amountAtStake] as [string, string]] : []),
    ] as [string, string][],
  };
  return {
    request, subject, message, amountAtStake, confirmed, ...parts,
    rule: RULE_META.find((r) => r.id === f.ruleId)?.name ?? f.ruleId,
    verification: verifyDraft(message, verifiedRecordFor(invoice, f, parts, opts.cite)),
    droppedCitations: cited.rejected.length,
  };
}

/** A checker for one draft's verified record. Build it once per kit, then call it on every edit. */
export const draftChecker = (invoice: Invoice, f: AuditFinding, kit: DisputeKit, cite?: CiteContext) => prepareVerifier(verifiedRecordFor(invoice, f, kit, cite));

/** One sentence for the person when the text holds a figure that is not in the record, or null when every figure checks out. */
export const draftCheckNote = (invoice: Invoice, f: AuditFinding, kit: DisputeKit, text: string, cite?: CiteContext): string | null =>
  draftWarning(draftChecker(invoice, f, kit, cite)(text));

/** Everything behind the message as plain text, to paste into an email thread or keep with your records. */
export function kitSummaryText(invoice: Invoice, f: AuditFinding, kit: DisputeKit): string {
  const row = ([k, v]: [string, string]) => `${k}: ${v}`;
  return [
    `Dispute kit: ${f.title}`,
    `Status: ${kit.confirmed ? "confirmed by me" : "automated finding, not confirmed"} (${f.confidence} confidence, ${kit.rule} check)`,
    "",
    "INVOICE", ...kit.invoiceFacts.map(row),
    ...(kit.lines.length ? ["", "LINE", ...kit.lines.map((l) => `${l.description}: ${l.quantity} × ${l.unitPrice} = ${l.total}${l.kind === "fee" ? " (fee)" : ""}`)] : []),
    "", "CALCULATION", ...kit.calculation.map(row), `Why: ${kit.why}`,
    "", `EVIDENCE (amounts in ${invoice.currency})`, ...kit.evidence.map((e) => `- ${e}`),
    ...(kit.citations.length ? ["", "SOURCES", ...citationLines(kit.citations).map((c) => `- ${c}`)] : []),
    "", `NOT CERTAIN: ${kit.uncertainty}`,
  ].join("\n");
}

/** A mailto: link from untrusted text. Control characters (CR/LF would add mail headers) are removed from the subject; the body keeps its line breaks, encoded. */
export function safeMailto(subject: string, body: string, maxBody = 1800, to = ""): string {
  const addr = /^[^\s@,;:?&<>"%]+@[^\s@,;:?&<>"%]+\.[^\s@,;:?&<>"%]+$/.test(to.trim()) ? encodeURIComponent(to.trim()).replace(/%40/g, "@") : ""; // anything that is not one plain address is left out
  const s = subject.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
  const b = body.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "");
  return `mailto:${addr}?subject=${encodeURIComponent(s)}&body=${encodeURIComponent(b.length > maxBody ? `${b.slice(0, maxBody)}\n…` : b)}`;
}

/** Where the bill's figures came from: the SHA-256 of what was read (the invoice's own integrity seal) and when it was read in. */
export interface PackSource { sha256: string; ingestedAt: string }
export interface PackOptions { /** Mask names, numbers and addresses. Needs `state`. */ redact?: boolean; /** Printed on the cover so the pack can be traced back to the bill as it was read. */ source?: PackSource; state?: AppState; /** Words to mask, when there is no `state` (on the server). */ terms?: string[] }

const HEX64 = /^[0-9a-f]{64}$/i;
/** The cover's plain-English summary and, when the bill carries them, its SHA-256 and ingestion time. Exact cents, no conversion between currencies. */
function packLead(invoice: Pick<Invoice, "currency" | "total" | "vendorName">, finding: Pick<AuditFinding, "amountAtRisk" | "confidence">, e: (s: string) => string, src?: PackSource): string {
  const at = D(finding.amountAtRisk).toFixed(2), total = D(invoice.total).toFixed(2);
  const sum = D(finding.amountAtRisk).isZero() ? `<p class="sum">This check found something to ask about on a ${invoice.currency} ${total} bill, but no amount is at stake.</p>` : `<p class="sum">${e(`Overbill's check suggests ${invoice.currency} ${at} of this ${invoice.currency} ${total} bill may have been charged in error (${finding.confidence} confidence). It is a question for the sender, not a confirmed error.`)}</p>`;
  const when = src && !Number.isNaN(Date.parse(src.ingestedAt)) ? new Date(src.ingestedAt).toISOString().replace("T", " ").slice(0, 19) + " UTC" : null;
  const prov = src && HEX64.test(src.sha256) && when ? `<p class="prov">Bill data read in on ${when}. SHA-256 of the bill as read: <code>${src.sha256.toLowerCase()}</code></p>` : "";
  return sum + prov;
}

/**
 * A printable one-finding dispute pack: the message (as edited), then the invoice, line, calculation, sources and evidence as lettered exhibits.
 * Standalone HTML to open and print or save as PDF. It states plainly that the finding is automated and unconfirmed.
 */
export function disputePackHtml(invoice: Pick<Invoice, "number" | "vendorName" | "currency" | "total">, finding: Pick<AuditFinding, "amountAtRisk" | "confidence">, kit: DisputeKit, message: string, now = new Date(), opts: PackOptions = {}): string {
  const w = writer(opts.state, opts.redact, opts.terms);
  const { e, table } = w;
  const facts = (pairs: [string, string][]) => `<table><tbody>${pairs.map(([k, v]) => `<tr><th>${e(k)}</th><td>${e(v)}</td></tr>`).join("")}</tbody></table>`;
  const lines = kit.lines.length ? table(["Line", "Qty", "Unit price", "Total"], kit.lines.map((l) => [`${l.description}${l.kind === "fee" ? " (fee)" : ""}`, l.quantity, l.unitPrice, l.total]), { numeric: [1, 2, 3] }) : "<p>This finding concerns the whole invoice rather than a single line.</p>";
  return exhibitHtml({
    lead: packLead(invoice, finding, e, opts.source),
    title: `Dispute pack: invoice ${invoice.number}`, subtitle: `${invoice.vendorName} · request: ${REQUEST_LABEL[kit.request]}`, now, w, redacted: w.redacted,
    totals: [{ label: "Invoice total", currency: invoice.currency, amount: invoice.total }, { label: "Amount in dispute", currency: invoice.currency, amount: finding.amountAtRisk }],
    csp: "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'",
    sections: [
      { title: "Message", body: `<pre>${e(message)}</pre>` },
      { title: "Invoice", body: facts(kit.invoiceFacts) },
      { title: kit.lines.length ? "Line in question" : "Scope", body: lines },
      { title: `Calculation (${kit.rule} check)`, body: `${facts(kit.calculation)}<p>${e(withoutAdvice(kit.why))}</p>` },
      ...(kit.citations.length ? [{ title: "Where to check it", body: table(["Source", "What it shows"], kit.citations.map((c) => [c.label, c.detail])) }] : []),
      { title: `Evidence (amounts in ${invoice.currency})`, body: `<ul>${kit.evidence.map((x) => `<li>${e(x)}</li>`).join("")}</ul>` },
    ],
    note: `This pack comes from an automated check (${finding.confidence} confidence) and is ${kit.confirmed ? "confirmed by the sender" : "not a confirmed error"}. ${withoutAdvice(kit.uncertainty)} Overbill prepared this document but did not send it.`,
  });
}

/** The draft held to the bill, the checks AND the ledger (what was paid, credited and is still open). Not allowed means a claim in it can be disproved from the person's own records. */
export const disputeGate = (invoice: Invoice, f: AuditFinding, kit: DisputeKit, text: string, state: Pick<AppState, "invoices" | "credits" | "recovery"> & { ap?: Pick<NonNullable<AppState["ap"]>, "shortPays"> }, cite?: CiteContext): DisputeGate =>
  gateDispute(text, verifiedRecordFor(invoice, f, kit, cite), ledgerFacts(state, invoice, Object.values(state.ap?.shortPays ?? {})));
