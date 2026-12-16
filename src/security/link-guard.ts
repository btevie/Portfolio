/**
 * Link checks for URLs found in emails and bills. Nothing here fetches or opens anything: it reads the address as text and says what
 * looks wrong with it, so the person sees a warning before ever clicking. Pure, linear, and bounded.
 */
const INVISIBLE = /[\u0000-\u001F\u007F-\u009F­؜᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]/g;
const SHORTENERS = new Set(["bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "is.gd", "buff.ly", "rebrand.ly", "cutt.ly", "shorturl.at", "rb.gy", "tiny.cc", "lnkd.in"]);
/** Second-level labels under which the registrable name is the third label ("example.co.uk"). */
const SLD = new Set(["co", "com", "org", "net", "gov", "ac", "edu"]);
const RISKY_TLD = new Set(["zip", "mov", "top", "xyz", "click", "country", "gq", "tk", "ml", "cf", "ga", "work", "support", "rest"]);

export type LinkFlag = "dangerous-scheme" | "userinfo" | "ip-host" | "punycode" | "mixed-script" | "hidden-characters" | "text-mismatch" | "lookalike" | "shortener" | "not-https" | "risky-tld" | "unparseable";
export interface LinkFinding { href: string; text: string; host: string; registrable: string; flags: LinkFlag[]; severity: "high" | "medium" | "low"; reasons: string[]; lookalikeOf?: string }

const REASON: Record<LinkFlag, string> = {
  "dangerous-scheme": "runs code or opens data instead of a web page",
  userinfo: "has a name before the @ that makes the real site look like another one",
  "ip-host": "points to a bare IP address, not a company name",
  punycode: "uses an encoded look-alike spelling of a domain (xn--)",
  "mixed-script": "mixes letters from different alphabets in one word",
  "hidden-characters": "contains invisible characters",
  "text-mismatch": "shows one address but goes to another",
  lookalike: "is spelled almost like a site you deal with",
  shortener: "is a shortened link that hides where it goes",
  "not-https": "is not encrypted (http)",
  "risky-tld": "ends in a domain type often used in scams",
  unparseable: "is not a valid web address",
};
const SEVERITY: Record<LinkFlag, "high" | "medium" | "low"> = {
  "dangerous-scheme": "high", userinfo: "high", "ip-host": "high", punycode: "high", "mixed-script": "high", "text-mismatch": "high", lookalike: "high",
  "hidden-characters": "medium", shortener: "medium", "risky-tld": "medium", "not-https": "low", unparseable: "medium",
};

/** The registrable domain, approximated without a public-suffix list: the last two labels, or three under co./com./org. style names. */
export function registrable(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const n = labels.length;
  return (SLD.has(labels[n - 2]) && labels[n - 1].length === 2 ? labels.slice(-3) : labels.slice(-2)).join(".");
}

/** Letters that are easily mistaken for others, folded to one form ("rnicrosoft" and "microsoft", "paypa1" and "paypal"). */
export function skeleton(label: string): string {
  return label.normalize("NFKC").toLowerCase()
    .replace(/[а]/g, "a").replace(/[е]/g, "e").replace(/[оο]/g, "o").replace(/[р]/g, "p").replace(/[с]/g, "c").replace(/[х]/g, "x").replace(/[у]/g, "y").replace(/[і]/g, "i")
    .replace(/rn/g, "m").replace(/vv/g, "w").replace(/cl/g, "d").replace(/[0]/g, "o").replace(/[1|!]/g, "l").replace(/5/g, "s").replace(/-/g, "");
}
function editDistance(a: string, b: string, cap = 2): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (Math.min(...cur) > cap) return cap + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** A known domain this one imitates: same after folding look-alike letters, or one character away for names long enough to matter. */
export function lookalikeOf(host: string, known: string[]): string | undefined {
  const mine = registrable(host);
  const label = mine.split(".")[0];
  for (const k of known) {
    const kr = registrable(k.toLowerCase());
    if (kr === mine) return undefined; // the real thing
    const kl = kr.split(".")[0];
    if (kl.length < 5) continue;
    if (skeleton(label) === skeleton(kl) || (label.length >= 6 && editDistance(label, kl, 1) <= 1)) return kr;
  }
  return undefined;
}

const URLISH = /^(?:https?:\/\/|www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/?#:]\S*)?$/i;
const hostOfText = (t: string): string | null => {
  const s = t.trim().replace(INVISIBLE, "");
  if (!URLISH.test(s)) return null;
  try { return new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`).hostname.toLowerCase(); } catch { return null; }
};

export interface LinkContext {
  /** Domains the person really deals with (the sender's, the vendor's). Used to spot copies of them. */
  knownDomains?: string[];
}

/** Everything wrong with one link, or null when nothing is. `text` is what the person would see as the link's label. */
export function analyzeLink(rawHref: string, text = "", ctx: LinkContext = {}): LinkFinding | null {
  const flags = new Set<LinkFlag>();
  const href = rawHref.trim();
  const hidden = INVISIBLE.test(href); INVISIBLE.lastIndex = 0;
  if (hidden) flags.add("hidden-characters");
  const clean = href.normalize("NFKC").replace(INVISIBLE, "");
  if (/^(?:javascript|data|vbscript|file|blob):/i.test(clean)) {
    flags.add("dangerous-scheme");
    return build(href, text, "", flags);
  }
  if (/^(?:mailto|tel|sms):/i.test(clean)) return flags.size ? build(href, text, "", flags) : null;
  let u: URL | null = null;
  try { u = new URL(clean); } catch { /* handled below */ }
  if (!u || !/^https?:$/.test(u.protocol)) { flags.add("unparseable"); return build(href, text, "", flags); }
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (u.username || u.password) flags.add("userinfo");
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || /^\[[0-9a-f:]+\]$/.test(host) || /^(?:0x[0-9a-f]+|\d{8,10})$/i.test(host)) flags.add("ip-host");
  if (host.split(".").some((l) => l.startsWith("xn--"))) flags.add("punycode");
  const raw = /^[a-z]+:\/\/(?:[^/?#@]*@)?([^/:?#]+)/i.exec(clean)?.[1] ?? host; // as written, before the browser turns it into xn-- form
  if (raw.split(".").some((l) => /\p{Script=Latin}/u.test(l) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(l))) flags.add("mixed-script");
  if (u.protocol === "http:") flags.add("not-https");
  if (SHORTENERS.has(registrable(host))) flags.add("shortener");
  if (RISKY_TLD.has(host.split(".").pop() ?? "")) flags.add("risky-tld");
  const shown = hostOfText(text);
  if (shown && registrable(shown) !== registrable(host)) flags.add("text-mismatch");
  const like = ctx.knownDomains?.length ? lookalikeOf(host, ctx.knownDomains) : undefined;
  if (like) flags.add("lookalike");
  return flags.size ? build(href, text, host, flags, like) : null;
}

function build(href: string, text: string, host: string, flags: Set<LinkFlag>, like?: string): LinkFinding | null {
  const list = [...flags];
  const rank = { high: 3, medium: 2, low: 1 } as const;
  const severity = list.reduce<"high" | "medium" | "low">((a, f) => (rank[SEVERITY[f]] > rank[a] ? SEVERITY[f] : a), "low");
  return {
    href: href.replace(INVISIBLE, "·").slice(0, 300), text: text.replace(INVISIBLE, "").slice(0, 120), host, registrable: host ? registrable(host) : "", flags: list, severity,
    reasons: list.map((f) => `The link ${REASON[f]}${f === "lookalike" && like ? ` (${like})` : ""}.`), ...(like ? { lookalikeOf: like } : {}),
  };
}

const MAX_LINKS = 200;
/** Anchors from an HTML part: href and visible label. One bounded pass; no DOM, nothing rendered or loaded. */
export function extractAnchors(html: string): { href: string; text: string }[] {
  const out: { href: string; text: string }[] = [];
  const src = html.slice(0, 400_000);
  const low = src.replace(/[A-Z]+/g, (s) => s.toLowerCase()); // ASCII only: the same length as src, whatever else is in it
  // The next ">" and the next "</a" are remembered, so thousands of "<a" with none after them cannot each rescan the rest.
  let i = 0, nextGt = -2, nextClose = -2;
  while (out.length < MAX_LINKS) {
    const start = low.indexOf("<a", i);
    if (start < 0) break;
    if (!/[\s>]/.test(low[start + 2] ?? "")) { i = start + 2; continue; } // <abbr>, <article>...
    if (nextGt !== -1 && nextGt < start) nextGt = src.indexOf(">", start);
    const gt = nextGt;
    if (gt < 0) break;
    if (gt - start > 2000) { i = start + 2; continue; }
    if (nextClose !== -1 && nextClose < gt) nextClose = low.indexOf("</a", gt);
    const end = nextClose;
    const m = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(src.slice(start, gt));
    if (m) out.push({ href: (m[1] ?? m[2] ?? m[3] ?? "").replace(/&amp;/g, "&").trim(), text: src.slice(gt + 1, end < 0 ? gt + 200 : Math.min(end, gt + 400)).replace(/<[^>]{0,200}>/g, "").replace(/\s+/g, " ").trim() });
    i = end < 0 ? gt + 1 : end + 3;
  }
  return out;
}

/** Bare URLs written in plain text. */
export function extractUrls(text: string): string[] {
  return [...new Set([...text.slice(0, 400_000).matchAll(/\bhttps?:\/\/[^\s<>"')\]]{3,300}/gi)].map((m) => m[0].replace(/[.,;:!?]+$/, "")))].slice(0, MAX_LINKS);
}

/** All findings for an email's links, most serious first. Duplicates are merged. */
export function guardLinks(anchors: { href: string; text: string }[], ctx: LinkContext = {}): LinkFinding[] {
  const seen = new Set<string>();
  const out: LinkFinding[] = [];
  for (const a of anchors) {
    const k = `${a.href}\u0000${a.text}`;
    if (seen.has(k)) continue; seen.add(k);
    const f = analyzeLink(a.href, a.text, ctx);
    if (f) out.push(f);
  }
  const rank = { high: 0, medium: 1, low: 2 } as const;
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** The domain part of an email address or "Name <a@b.c>" header, lowercased, or undefined. */
export const senderDomain = (from: string): string | undefined => /@([a-z0-9.-]+\.[a-z]{2,})\b/i.exec(from)?.[1]?.toLowerCase();

/** An address for display: the host, so the person reads where it goes, never a clickable link. Low-severity findings are left out of notes. */
export function linkNotes(findings: LinkFinding[], max = 4): string[] {
  const serious = findings.filter((f) => f.severity !== "low");
  const notes = serious.slice(0, max).map((f) => `Suspicious link ${f.host ? `to ${f.host}` : "(no valid address)"}${f.text && f.text !== f.host ? ` shown as "${f.text.slice(0, 60)}"` : ""}: ${f.reasons[0].replace(/^The link /, "it ").replace(/\.$/, "")}. Do not click it; open your vendor's site yourself.`);
  if (serious.length > max) notes.push(`${serious.length - max} more suspicious link${serious.length - max === 1 ? "" : "s"} in this email.`);
  return notes;
}
