/**
 * Outlook .msg files are read on this device and rewritten as a standard saved email (.eml) in memory, so they go through the same
 * checks as any email: the attachments are taken out, link and hidden-text warnings apply, and a reply can be matched to a case.
 */
import { looksLikeCfb, readCfb, type CfbEntry } from "./cfb";

const dec16 = new TextDecoder("utf-16le"), dec1252 = new TextDecoder("windows-1252");
const b64 = (bytes: Uint8Array) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x6000) s += String.fromCharCode(...bytes.subarray(i, i + 0x6000)); return btoa(s).replace(/.{76}/g, "$&\r\n"); };
const utf8 = (s: string) => new TextEncoder().encode(s);
const header = (v: string) => v.replace(/[\r\n]+/g, " ").trim();
const safeName = (v: string) => v.replace(/[\r\n"\\/]+/g, "_").slice(0, 150);
const MIME: Record<string, string> = { pdf: "application/pdf", csv: "text/csv", txt: "text/plain", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", heic: "image/heic", html: "text/html", xml: "application/xml" };

export interface MsgParts { subject: string; from: string; headers: string; text: string; html: string; attachments: { name: string; data: Uint8Array }[] }

export function readMsg(data: ArrayBuffer): MsgParts {
  const bytes = new Uint8Array(data);
  if (!looksLikeCfb(bytes)) throw new Error("This is not a real Outlook .msg file.");
  const cfb = readCfb(bytes);
  const prop = (dir: string, tag: string): Uint8Array | null => {
    const e = cfb.entries.find((x: CfbEntry) => x.type === 2 && x.path.toLowerCase().startsWith(`${dir}__substg1.0_${tag}`.toLowerCase()) && !x.path.slice(dir.length).includes("/"));
    return e ? cfb.read(e) : null;
  };
  const str = (dir: string, tag: string): string => {
    const e = cfb.entries.find((x) => x.type === 2 && !x.path.slice(dir.length).includes("/") && x.path.toLowerCase().startsWith(`${dir}__substg1.0_${tag}`.toLowerCase()));
    if (!e) return "";
    const b = cfb.read(e);
    return (/001f$/i.test(e.name) ? dec16.decode(b) : dec1252.decode(b)).replace(/\0+$/g, "");
  };
  const subject = str("", "0037"), senderName = str("", "0C1A"), senderMail = str("", "0C1F") || str("", "5D01");
  const text = str("", "1000"), html = (() => { const b = prop("", "1013"); return b ? (/<meta[^>]+utf-8/i.test(dec1252.decode(b.subarray(0, 2000))) ? new TextDecoder().decode(b) : dec1252.decode(b)) : str("", "1013"); })();
  const headers = str("", "007D");
  const attachments: MsgParts["attachments"] = [];
  const dirs = [...new Set(cfb.entries.filter((e) => e.type === 1 && /^__attach_version1\.0_#[0-9a-f]+$/i.test(e.path)).map((e) => e.path))].slice(0, 20);
  for (const d of dirs) {
    const dir = `${d}/`;
    const data = prop(dir, "3701");
    if (!data || !data.length) continue; // an embedded message or a link: nothing to read
    let name = str(dir, "3707") || str(dir, "3704");
    if (!name) name = `attachment${str(dir, "3703")}`;
    attachments.push({ name: safeName(name) || "attachment", data });
  }
  if (!subject && !text && !html && !attachments.length) throw new Error("This Outlook message has no readable content.");
  return { subject, from: senderMail ? (senderName ? `"${senderName.replace(/"/g, "")}" <${senderMail}>` : senderMail) : senderName, headers, text, html, attachments };
}

/** The message as RFC 822 bytes. Only headers that matter to the safety checks are copied from the original transport headers. */
export function msgToEml(data: ArrayBuffer): ArrayBuffer {
  const m = readMsg(data);
  const keep = (name: string) => new RegExp(`^${name}:[^\\r\\n]*(?:\\r?\\n[ \\t][^\\r\\n]*)*`, "im").exec(m.headers)?.[0];
  const boundary = `=_overbill_${"x".repeat(8)}_${(data.byteLength * 7919) % 100000}`;
  const lines = [
    `From: ${header(m.from) || "unknown"}`, `Subject: ${header(m.subject)}`,
    ...["Date", "Reply-To", "Return-Path"].map(keep).filter((x): x is string => !!x),
    "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary="${boundary}"`, "",
  ];
  const part = (type: string, body: Uint8Array, extra = "") => [`--${boundary}`, `Content-Type: ${type}${extra}`, "Content-Transfer-Encoding: base64", ...(extra.includes("filename") ? [] : []), "", b64(body)].join("\r\n");
  const parts: string[] = [];
  if (m.html && m.text) parts.push(`--${boundary}\r\nContent-Type: multipart/alternative; boundary="${boundary}_alt"\r\n\r\n--${boundary}_alt\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(utf8(m.text))}\r\n--${boundary}_alt\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(utf8(m.html))}\r\n--${boundary}_alt--`);
  else if (m.html) parts.push(part("text/html; charset=utf-8", utf8(m.html)));
  else if (m.text) parts.push(part("text/plain; charset=utf-8", utf8(m.text)));
  for (const a of m.attachments) {
    const ext = a.name.split(".").pop()?.toLowerCase() ?? "";
    parts.push([`--${boundary}`, `Content-Type: ${MIME[ext] ?? "application/octet-stream"}; name="${a.name}"`, "Content-Transfer-Encoding: base64", `Content-Disposition: attachment; filename="${a.name}"`, "", b64(a.data)].join("\r\n"));
  }
  const out = utf8([...lines, ...parts, `--${boundary}--`, ""].join("\r\n"));
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
}
