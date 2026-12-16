/**
 * Structured payment and e-invoice payloads against what the bill shows: Swiss QR-bill, ISO 20022 (pain / pacs / camt) and
 * UBL / XRechnung / ZUGFeRD / Factur-X. Amounts are compared as integer minor units, references and accounts as normalised text.
 */
import { parseEInvoice } from "../audit/domains/einvoice";
import { parseXml, pick, txt, type XNode } from "../audit/domains/xml";
import type { AuditFinding, Invoice } from "../types";
import { minor, nicheFinding, show, type NicheFinding } from "./shared";
import type { StructuredPayload } from "./types";

const alnum = (s: string | undefined) => (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const abs = (n: bigint) => (n < BigInt(0) ? -n : n);

/** ISO 13616 mod-97 over the rearranged IBAN, in chunks so no number ever exceeds 32 bits. */
export function ibanValid(raw: string): boolean {
  const s = alnum(raw);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  let rem = 0;
  for (const ch of s.slice(4) + s.slice(0, 4)) for (const d of /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55)) rem = (rem * 10 + Number(d)) % 97;
  return rem === 1;
}

/** ISO 11649 creditor reference ("RF18 5390 0754 7034"): same mod-97 over the rearranged text. */
export function scorValid(raw: string): boolean {
  const s = alnum(raw);
  if (!/^RF\d{2}[A-Z0-9]{1,21}$/.test(s)) return false;
  let rem = 0;
  for (const ch of s.slice(4) + s.slice(0, 4)) for (const d of /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55)) rem = (rem * 10 + Number(d)) % 97;
  return rem === 1;
}

/** The Swiss QR reference (27 digits): recursive modulo-10 check digit. */
export function qrrValid(raw: string): boolean {
  const s = raw.replace(/\s+/g, "");
  if (!/^\d{27}$/.test(s)) return false;
  const table = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5];
  let carry = 0;
  for (const ch of s.slice(0, 26)) carry = table[(carry + Number(ch)) % 10];
  return (10 - carry) % 10 === Number(s[26]);
}

export interface SwissQr { iban: string; creditor: string; amount?: string; currency: string; refType: string; reference: string; message: string }
/** The text of a Swiss QR-bill code (SIX Implementation Guidelines: header "SPC", 31+ lines). Null when it is not one. */
export function parseSwissQr(text: string): SwissQr | null {
  const l = text.replace(/^﻿/, "").split(/\r?\n/).map((x) => x.trim());
  if (l[0] !== "SPC" || !/^0[12]\d{2}$/.test(l[1] ?? "") || l.length < 30) return null;
  const amount = l[18] ?? "";
  if (amount !== "" && !/^\d{1,9}\.\d{2}$/.test(amount)) return null;
  return { iban: alnum(l[3]), creditor: l[5] ?? "", ...(amount ? { amount } : {}), currency: (l[19] ?? "").toUpperCase(), refType: l[27] ?? "", reference: (l[28] ?? "").replace(/\s+/g, ""), message: l[29] ?? "" };
}

export interface Iso20022Tx { amount?: string; currency?: string; iban?: string; reference?: string; text: string }
const all = (n: XNode, name: string, out: XNode[] = []): XNode[] => { for (const c of n.children) { if (c.name === name) out.push(c); all(c, name, out); } return out; };
const money = (n: XNode | undefined) => { const t = n?.text.trim(); return t && /^\d{1,15}(\.\d{1,5})?$/.test(t) ? { amount: t, currency: n!.attrs.Ccy } : undefined; };

/** Credit transfers (pain.001, pacs.008) and booked entries (camt.052/053/054) as a plain list. */
export function readIso20022(xml: string): Iso20022Tx[] {
  const root = parseXml(xml);
  if (!all(root, "CdtTrfTxInf").length && !all(root, "Ntry").length) throw new Error("not ISO 20022");
  const out: Iso20022Tx[] = [];
  const add = (d: XNode, fallbackAmt?: XNode) => {
    const a = money(pick(d, "Amt", "InstdAmt")) ?? money(pick(d, "IntrBkSttlmAmt")) ?? money(pick(d, "Amt")) ?? money(pick(d, "AmtDtls", "TxAmt", "Amt")) ?? money(fallbackAmt);
    const iban = all(d, "CdtrAcct").map((x) => txt(x, "Id", "IBAN")).find(Boolean);
    const refs = [...all(d, "CdtrRefInf").map((x) => txt(x, "Ref")), ...all(d, "Ustrd").map((x) => x.text.trim()), txt(d, "PmtId", "EndToEndId"), ...all(d, "EndToEndId").map((x) => x.text.trim())].filter((x): x is string => !!x && x !== "NOTPROVIDED");
    out.push({ ...a, ...(iban ? { iban: alnum(iban) } : {}), ...(refs[0] ? { reference: refs[0] } : {}), text: refs.join(" ") });
  };
  for (const t of all(root, "CdtTrfTxInf")) add(t);
  for (const e of all(root, "Ntry")) { const dt = all(e, "TxDtls"); const amt = pick(e, "Amt"); if (dt.length) dt.forEach((d) => add(d, dt.length === 1 ? amt : undefined)); else add(e, amt); }
  return out.slice(0, 500);
}

const IN = /(?:rechnung|invoice|facture|fattura|inv|re|rg)\.?\s*(?:nr\.?|no\.?|n°|#|:)?\s*([A-Z0-9][A-Z0-9/-]{2,})/i;

export function payloadFindings(inv: Invoice): AuditFinding[] {
  const out: AuditFinding[] = [];
  const cur = inv.currency;
  const total = minor(inv.total, cur);
  const wanted = (m: bigint) => m === total || (inv.paidAmount !== undefined && m === total - minor(inv.paidAmount, cur));
  const mk = (f: Omit<NicheFinding, "pack" | "ruleId" | "confidence" | "confidenceReason" | "uncertainty" | "likely"> & Partial<NicheFinding>) => out.push(nicheFinding(inv, {
    pack: "payload", ruleId: "arithmetic", confidence: "high", confidenceReason: "Both figures were read exactly from the payload and from the bill, in whole minor units.",
    uncertainty: "If the payload belongs to a different or a corrected version of this bill, that version is the one to compare.", likely: true, ...f,
  }));
  const bill = inv.number;
  const ibanOf = inv.payDetails?.iban ? alnum(inv.payDetails.iban) : undefined;

  const sharedChecks = (src: string, p: { amount?: string; currency?: string; iban?: string; references: string[] }) => {
    const slug = src.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    if (p.amount !== undefined) {
      const pm = minor(p.amount, p.currency ?? cur);
      if ((p.currency ?? cur) === cur && !wanted(pm)) mk({ code: `${slug}-amount`, title: `${src} asks for a different amount than the bill shows`, explanation: `The ${src} payload carries ${show(pm, cur)} but the bill shows ${show(total, cur)}. Paying from the payload would pay the payload's amount, not the one you read.`, expected: show(total, cur), actual: show(pm, cur), risk: abs(pm - total), evidence: [`${src} amount: ${p.amount} ${p.currency ?? cur}`, `Bill total: ${inv.total} ${cur}`], action: "Do not pay from the code or file. Ask the vendor which amount is right and for a corrected bill." });
    }
    if (p.currency && p.currency !== cur) mk({ code: `${slug}-currency`, title: `${src} is in ${p.currency}, the bill is in ${cur}`, explanation: `The payload names ${p.currency} while the bill is in ${cur}. An amount in the wrong currency is a different price.`, expected: cur, actual: p.currency, risk: BigInt(0), evidence: [`${src} currency: ${p.currency}`, `Bill currency: ${cur}`], action: "Ask the vendor to confirm the currency before paying." });
    if (p.iban) {
      if (!ibanValid(p.iban)) mk({ code: `${slug}-iban-checksum`, title: `The account number in the ${src} fails its own check`, explanation: `${p.iban} is not a valid IBAN (the check digits do not add up), so a payment to it would be rejected or mis-sent.`, expected: "A valid IBAN", actual: p.iban, risk: BigInt(0), evidence: [`${src} account: ${p.iban}`], action: "Ask the vendor for their account number in writing." });
      else if (ibanOf && ibanOf !== p.iban) mk({ code: `${slug}-iban`, title: `${src} pays a different account than the bill names`, explanation: `The payload sends the money to ${p.iban} but the bill names ${ibanOf}. A changed account on a bill is the usual sign of payment diversion.`, expected: ibanOf, actual: p.iban, risk: total, severity: "high", evidence: [`${src} account: ${p.iban}`, `Account on the bill: ${ibanOf}`], action: "Phone the vendor on a number you already had, and confirm the account before paying." });
    }
    const named = p.references.map((r) => IN.exec(r)?.[1]).find(Boolean);
    if (named && alnum(named) !== alnum(bill) && !alnum(bill).includes(alnum(named))) mk({ code: `${slug}-reference`, title: `${src} points at invoice ${named}, not ${bill}`, explanation: `The payment reference names invoice ${named} but this bill is ${bill}. The payment would be booked against another bill.`, expected: bill, actual: named, risk: BigInt(0), confidence: "medium", confidenceReason: "A reference can quote an older number on purpose (a reminder, a reissue).", evidence: [`Reference: ${p.references.join(" | ").slice(0, 200)}`], action: "Ask the vendor which invoice this payment will be booked against." });
  };

  for (const pl of (inv.payloads ?? []) as StructuredPayload[]) {
    try {
      if (pl.kind === "swiss-qr") {
        const q = parseSwissQr(pl.text);
        if (!q) { mk({ code: "swiss-qr-unreadable", title: "The Swiss QR-bill text could not be read", explanation: "The saved QR payload does not follow the Swiss QR-bill layout, so it could not be compared with the bill.", expected: "SPC layout", actual: "unreadable", risk: BigInt(0), confidence: "low", likely: false, severity: "low", evidence: [], action: "Re-enter the text of the QR code." }); continue; }
        sharedChecks("Swiss QR-bill", { amount: q.amount, currency: q.currency, iban: q.iban, references: [q.reference, q.message] });
        const qrIban = /^\d{5}/.test(q.iban.slice(4, 9)) && Number(q.iban.slice(4, 9)) >= 30000 && Number(q.iban.slice(4, 9)) <= 31999;
        if (qrIban && q.refType !== "QRR") mk({ code: "swiss-qr-reftype", title: "QR-IBAN without a QR reference", explanation: "An account in the QR-IBAN range must come with a 27-digit QR reference (QRR). This QR-bill does not, so a bank will not accept it as issued.", expected: "QRR", actual: q.refType || "none", risk: BigInt(0), evidence: [`Reference type: ${q.refType || "none"}`], action: "Ask the vendor for a corrected QR-bill." });
        else if (q.refType === "QRR" && !qrrValid(q.reference)) mk({ code: "swiss-qr-checksum", title: "The QR reference fails its check digit", explanation: "A QR reference ends in a check digit calculated from the other 26. This one does not match, so the reference was mistyped or altered.", expected: "A valid 27-digit reference", actual: q.reference, risk: BigInt(0), evidence: [`Reference: ${q.reference}`], action: "Ask the vendor to confirm the reference." });
        else if (q.refType === "SCOR" && !scorValid(q.reference)) mk({ code: "swiss-qr-scor", title: "The creditor reference fails its check", explanation: "An ISO 11649 reference (RF…) has two check digits that must agree with the rest. This one does not.", expected: "A valid RF reference", actual: q.reference, risk: BigInt(0), evidence: [`Reference: ${q.reference}`], action: "Ask the vendor to confirm the reference." });
      } else if (pl.kind === "iso20022") {
        const txs = readIso20022(pl.text);
        const key = alnum(bill);
        const hits = key.length >= 3 ? txs.filter((t) => alnum(t.text).includes(key)) : [];
        const mine = hits.length ? hits : txs.length === 1 ? txs : [];
        for (const t of mine.slice(0, 5)) sharedChecks("ISO 20022 payment", { amount: t.amount, currency: t.currency, iban: t.iban, references: [t.text] });
      } else {
        const e = parseEInvoice(pl.text);
        const payTotal = e.totals.taxInclusive ?? e.totals.payable;
        sharedChecks("E-invoice", { amount: payTotal, currency: e.currency, iban: e.payment?.iban, references: [] });
        if (e.number && alnum(e.number) !== alnum(bill)) mk({ code: "einv-number", title: `The e-invoice is numbered ${e.number}, the bill ${bill}`, explanation: "The structured invoice and the bill show different numbers: one of them belongs to another document.", expected: bill, actual: e.number, risk: BigInt(0), evidence: [`E-invoice number: ${e.number}`, `Bill number: ${bill}`], action: "Ask the vendor which document is the real invoice." });
        if (e.totals.tax !== undefined && minor(e.totals.tax, cur) !== minor(inv.taxAmount, cur) && (!e.currency || e.currency === cur)) mk({ code: "einv-tax", ruleId: "tax", title: "The e-invoice carries a different VAT total than the bill", explanation: `The e-invoice says VAT is ${show(minor(e.totals.tax, cur), cur)}, the bill shows ${show(minor(inv.taxAmount, cur), cur)}.`, expected: show(minor(e.totals.tax, cur), cur), actual: show(minor(inv.taxAmount, cur), cur), risk: abs(minor(e.totals.tax, cur) - minor(inv.taxAmount, cur)), evidence: [`E-invoice VAT: ${e.totals.tax}`, `Bill VAT: ${inv.taxAmount}`], action: "Ask for the VAT to be corrected on whichever document is wrong." });
        if (e.dueDate && inv.dueDate && e.dueDate !== inv.dueDate) mk({ code: "einv-due", ruleId: "dates", title: "The e-invoice has a different due date than the bill", explanation: `The structured invoice is due ${e.dueDate}; the bill shows ${inv.dueDate}.`, expected: e.dueDate, actual: inv.dueDate, risk: BigInt(0), confidence: "medium", evidence: [`E-invoice due: ${e.dueDate}`, `Bill due: ${inv.dueDate}`], action: "Confirm the due date with the vendor.", likely: false });
        if (e.sellerTaxId && inv.payDetails?.taxId && alnum(inv.payDetails.taxId) !== e.sellerTaxId) mk({ code: "einv-taxid", title: "The e-invoice names a different VAT number than the bill", explanation: `The seller's VAT number is ${e.sellerTaxId} in the e-invoice and ${inv.payDetails.taxId} on the bill.`, expected: inv.payDetails.taxId, actual: e.sellerTaxId, risk: BigInt(0), severity: "high", evidence: [`E-invoice: ${e.sellerTaxId}`, `Bill: ${inv.payDetails.taxId}`], action: "Verify the seller before paying." });
        const items = inv.lineItems.filter((l) => l.kind === "item");
        if (items.length === e.lines.length && (!e.currency || e.currency === cur)) e.lines.forEach((pl2, i) => {
          const shown = minor(items[i].total, cur), net = minor(pl2.lineTotal, cur) + minor(pl2.adjust, cur);
          if (shown !== minor(pl2.lineTotal, cur) && shown !== net) mk({ code: "einv-line", lineId: items[i].id, title: `Line "${items[i].description}" differs from the e-invoice`, explanation: `The e-invoice line "${pl2.name}" is ${show(minor(pl2.lineTotal, cur), cur)} but the bill shows ${show(shown, cur)}.`, expected: show(minor(pl2.lineTotal, cur), cur), actual: show(shown, cur), risk: abs(shown - minor(pl2.lineTotal, cur)), evidence: [`E-invoice line ${pl2.id}: ${pl2.lineTotal}`, `Bill line "${items[i].description}": ${items[i].total}`], action: "Ask the vendor which line is right." });
        });
      }
    } catch {
      mk({ code: `${pl.kind}-unreadable`, title: "A saved payment or invoice file could not be read", explanation: "The structured file kept with this bill is not well-formed, so it was not compared with the bill.", expected: "A readable file", actual: "unreadable", risk: BigInt(0), confidence: "low", likely: false, severity: "low", evidence: [], action: "Attach the file again, or remove it." });
    }
  }
  return out;
}
