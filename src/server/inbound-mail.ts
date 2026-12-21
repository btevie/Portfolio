import { createHash } from "node:crypto";
import { z } from "zod";
import { addItem, addNote, allowedName, userForRecipient, type AddResult } from "./inbox";

/**
 * One incoming email, from Postmark's inbound JSON or from the same fields in plain form. Other services can be pointed at this
 * with a small forwarder: send {to, from, subject, text, attachments: [{filename, contentBase64}]}.
 */
const Attachment = z.object({
  Name: z.string().max(300).optional(), filename: z.string().max(300).optional(),
  Content: z.string().optional(), contentBase64: z.string().optional(),
  ContentType: z.string().max(120).optional(),
  ContentID: z.string().max(500).optional(), contentId: z.string().max(500).optional(),
  Disposition: z.string().max(40).optional(), disposition: z.string().max(40).optional(),
});
const Mail = z.object({
  To: z.string().max(2000).optional(), to: z.string().max(2000).optional(),
  OriginalRecipient: z.string().max(500).optional(),
  From: z.string().max(500).optional(), from: z.string().max(500).optional(),
  Subject: z.string().max(1000).optional(), subject: z.string().max(1000).optional(),
  MessageID: z.string().max(500).optional(), messageId: z.string().max(500).optional(),
  TextBody: z.string().max(400_000).optional(), text: z.string().max(400_000).optional(),
  Attachments: z.array(Attachment).max(20).optional(), attachments: z.array(Attachment).max(20).optional(),
});

export type InboundOutcome = { accepted: number; results: AddResult[]; recipient: boolean };

const BILLISH = /(invoice|factuur|rekening|bill|receipt|statement|amount due|te betalen|total|totaal|btw|vat)/i;

/** True only when the address itself (not a display name) is on google.com or a subdomain of it. */
export function fromGoogle(sender: string): boolean {
  const angle = /<([^<>]+)>\s*$/.exec(sender.trim());
  const addr = (angle ? angle[1] : sender).trim().toLowerCase();
  return /^[^@\s<>]+@(?:[a-z0-9-]+\.)*google\.com$/.test(addr);
}

export function handleInbound(raw: unknown): InboundOutcome {
  const parsed = Mail.safeParse(raw);
  if (!parsed.success) return { accepted: 0, results: [], recipient: false };
  const m = parsed.data;
  const recipients = [m.OriginalRecipient, m.To ?? m.to].filter(Boolean).join(",").split(",");
  const userId = recipients.map(userForRecipient).find((u): u is string => !!u) ?? null;
  // Unknown address: do nothing and say nothing. The same reply as a good one, so addresses cannot be guessed.
  if (!userId) return { accepted: 0, results: [], recipient: false };
  const sender = m.From ?? m.from ?? "", subject = m.Subject ?? m.subject ?? "";
  const id = m.MessageID ?? m.messageId ?? createHash("sha256").update(`${sender}|${subject}|${(m.TextBody ?? m.text ?? "").slice(0, 500)}`).digest("hex");
  const results: AddResult[] = [];
  // Gmail asks the new forwarding address to confirm itself with a code. Show the code on the settings page, so setup needs no second inbox.
  if (/forwarding confirmation/i.test(subject) && fromGoogle(sender)) {
    const code = /\b(\d{6,9})\b/.exec(`${subject} ${m.TextBody ?? m.text ?? ""}`)?.[1];
    if (code) addNote(userId, `${id}|confirm`, "Gmail forwarding confirmation", `Your Gmail confirmation code is ${code}. Type it into Gmail's forwarding settings to finish.`);
    return { accepted: 0, results, recipient: true };
  }
  let any = false;
  for (const a of m.Attachments ?? m.attachments ?? []) {
    const name = a.Name ?? a.filename ?? "attachment", b64 = a.Content ?? a.contentBase64 ?? "";
    if (!allowedName(name) || !b64) continue;
    const bytes = Buffer.from(b64, "base64");
    // Inline pictures (logos, signatures) are part of the message, not a bill. They neither count as one nor block the body fallback.
    const inline = !!(a.ContentID ?? a.contentId) || /inline/i.test(a.Disposition ?? a.disposition ?? "") || (/^image\//i.test(a.ContentType ?? "") && bytes.length < 30_000 && !/invoice|factuur|rekening|bill|receipt|scan/i.test(name));
    if (inline) continue;
    any = true;
    results.push(addItem(userId, { source: "forward", sender, subject, filename: name, bytes, dedupeKey: `${id}|${name}|${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}` }));
  }
  // No attachment, but the message itself reads like a bill (many shops put the invoice in the body).
  const body = (m.TextBody ?? m.text ?? "").trim();
  if (!any && body.length >= 40 && BILLISH.test(`${subject} ${body.slice(0, 4000)}`)) {
    results.push(addItem(userId, { source: "forward", sender, subject, filename: "email.txt", bytes: Buffer.from(`Subject: ${subject}\nFrom: ${sender}\n\n${body}`, "utf8"), dedupeKey: `${id}|body` }));
  }
  return { accepted: results.filter((r) => r === "added").length, results, recipient: true };
}
