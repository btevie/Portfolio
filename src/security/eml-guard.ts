import { foldConfusables, hasBidiOverride, imitatesLatin, mixedScriptWords, stripInvisible } from "./text-guard";

/**
 * Header and wording checks for a saved email, before anything in it is trusted. A pure function of the From, Reply-To and
 * Return-Path headers and the text. `hold` means: do not pay or change any payee on the strength of this email until the
 * sender is confirmed by another route (a phone number you already had, not one from the email).
 */
export type EmlRiskKind = "reply_to_mismatch" | "return_path_mismatch" | "lookalike_sender" | "hidden_characters" | "urgency" | "bank_change" | "no_sender";
export interface EmlRisk { kind: EmlRiskKind; severity: "high" | "medium"; text: string }
export interface EmlRiskResult { risks: EmlRisk[]; hold: boolean }

const MULTI_PART_TLD = new Set(["co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au", "co.nz", "co.jp", "com.br", "co.za", "com.mx", "co.in", "co.id", "or.id", "ac.id", "go.id", "web.id", "my.id", "com.sg", "com.my", "com.hk", "com.tw", "com.cn", "net.cn", "org.cn", "com.tr", "com.ar", "com.co", "com.pe", "com.ua", "com.ph", "com.vn", "co.kr", "or.kr", "co.th", "co.il", "com.pk", "com.ng", "co.ke", "com.eg", "com.sa", "ne.jp", "or.jp", "ac.jp", "gov.au", "edu.au", "me.uk", "ltd.uk", "plc.uk"]); // not the full public-suffix list: the common two-part suffixes

/** Address in `Name <a@b.c>` or bare form; the domain lowercased, without a trailing dot. Null when none can be read. */
export function addressOf(header: string | undefined): { address: string; domain: string } | null {
  if (!header) return null;
  const h = stripInvisible(header);
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(h) ?? /([^\s<>",;()]+@[^\s<>",;()]+)/.exec(h);
  if (!m) return null;
  const address = m[1].toLowerCase().replace(/^mailto:/, "");
  const domain = address.slice(address.lastIndexOf("@") + 1).replace(/\.$/, "");
  return domain.includes(".") ? { address, domain } : null;
}
/** The registrable part of a domain: mail.example.com and example.com agree; example.co.uk is not co.uk. */
export function baseDomain(domain: string): string {
  const p = domain.split(".");
  if (p.length <= 2) return domain;
  return MULTI_PART_TLD.has(p.slice(-2).join(".")) ? p.slice(-3).join(".") : p.slice(-2).join(".");
}

const URGENCY = /\b(urgent(ly)?|immediately|asap|right away|today only|within (24|48) hours|final notice|last warning|account (will be )?(suspended|closed|blocked)|overdue notice|dringend|sofort|spoed|onmiddellijk)\b/i;
const BANK_CHANGE = /\b((new|updated|changed|different|revised)\s+(bank|account|iban|payment|wire|banking)\s+(details|account|number|instructions|information)|(bank|account|iban|payment)\s+(details|number)\s+(have\s+)?(changed|are\s+changing|has\s+changed)|(please\s+)?(update|change)\s+(your\s+)?(records|bank|payee)|(pay|transfer|wire)\s+(to|into)\s+(the\s+)?(new|this)\s+account|nieuw\s+(rekeningnummer|iban)|gewijzigd\s+rekeningnummer|neue\s+bankverbindung)\b/i;

export function checkEml(mail: { from?: string; replyTo?: string; returnPath?: string; subject?: string; text?: string }): EmlRiskResult {
  const risks: EmlRisk[] = [];
  const from = addressOf(mail.from), reply = addressOf(mail.replyTo), ret = addressOf(mail.returnPath);
  if (!from) risks.push({ kind: "no_sender", severity: "medium", text: "The email has no readable sender address." });
  if (from && reply && baseDomain(from.domain) !== baseDomain(reply.domain)) risks.push({ kind: "reply_to_mismatch", severity: "high", text: `Replies go to ${reply.domain}, not to ${from.domain}, where the email says it comes from.` });
  if (from && ret && baseDomain(from.domain) !== baseDomain(ret.domain)) risks.push({ kind: "return_path_mismatch", severity: "medium", text: `The bounce address is on ${ret.domain}, not ${from.domain}. Mailing services do this legitimately; a forged sender does too.` });
  const headers = [mail.from, mail.replyTo, mail.returnPath, mail.subject].filter(Boolean).join(" ");
  const odd = [...new Set([...(from ? [from.domain] : []), ...(reply ? [reply.domain] : [])].filter((d) => mixedScriptWords(d).length || d.split(".").some(imitatesLatin) || /xn--/.test(d)))];
  if (odd.length) risks.push({ kind: "lookalike_sender", severity: "high", text: `The sender domain ${odd.join(", ")} uses look-alike letters or an encoded form${odd.some((d) => foldConfusables(d) !== d) ? `; it reads as ${odd.map(foldConfusables).join(", ")}` : ""}.` });
  if (hasBidiOverride(headers) || hasBidiOverride(mail.text ?? "") || /[​-‍⁠﻿]/.test(`${headers}${mail.text ?? ""}`)) risks.push({ kind: "hidden_characters", severity: "medium", text: "The email contains hidden or direction-changing characters, which can make text read differently from what it is. They were removed." });
  const body = stripInvisible(`${mail.subject ?? ""}\n${mail.text ?? ""}`);
  if (BANK_CHANGE.test(body)) risks.push({ kind: "bank_change", severity: "high", text: "The email asks you to use new or changed bank details." });
  if (URGENCY.test(body)) risks.push({ kind: "urgency", severity: "medium", text: "The email pressures you to act quickly." });
  const kinds = new Set(risks.map((r) => r.kind));
  // A mismatch, a look-alike sender or a bank-detail change each decides it alone; urgency only counts together with another sign.
  const hold = kinds.has("reply_to_mismatch") || kinds.has("lookalike_sender") || kinds.has("bank_change") || (kinds.has("urgency") && risks.length > 1);
  return { risks, hold };
}

export const HOLD_ADVICE = "Out-of-band verification hold: before you pay, or change any bank detail, confirm the request by phone on a number you already had, not one from this email.";
