/**
 * A small, defensive XML tokenizer for office files (xlsx, ods, docx). It never expands custom entities, never fetches anything and
 * does a single linear pass, so a hostile file cannot make it loop or balloon. Only the five standard entities and numeric references are decoded.
 */
export interface Tok { kind: "open" | "close" | "self" | "text"; name: string; attrs: Record<string, string>; text: string }

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export function decodeEntities(s: string): string {
  if (!s.includes("&")) return s;
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/gi, (m, e: string) => {
    if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : ""; }
    return ENT[e.toLowerCase()] ?? m;
  });
}

const ATTR = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
function attrs(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!src) return out;
  ATTR.lastIndex = 0;
  for (let m = ATTR.exec(src), n = 0; m && n < 40; m = ATTR.exec(src), n++) out[m[1]] = decodeEntities(m[2] ?? m[3] ?? "");
  return out;
}

/** Tokens of an XML document. Comments, processing instructions and DOCTYPE declarations are skipped; CDATA becomes text. */
export function* tokens(xml: string, maxTokens = 3_000_000): Generator<Tok> {
  let i = 0, n = 0;
  const len = xml.length;
  while (i < len && n++ < maxTokens) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) { const t = xml.slice(i); if (t.trim()) yield { kind: "text", name: "", attrs: {}, text: decodeEntities(t) }; return; }
    if (lt > i) { const t = xml.slice(i, lt); if (t.trim() || t.includes(" ")) yield { kind: "text", name: "", attrs: {}, text: decodeEntities(t) }; }
    if (xml.startsWith("<!--", lt)) { const e = xml.indexOf("-->", lt + 4); if (e < 0) return; i = e + 3; continue; }
    if (xml.startsWith("<![CDATA[", lt)) { const e = xml.indexOf("]]>", lt + 9); const t = xml.slice(lt + 9, e < 0 ? len : e); if (t) yield { kind: "text", name: "", attrs: {}, text: t }; if (e < 0) return; i = e + 3; continue; }
    if (xml[lt + 1] === "?" || xml[lt + 1] === "!") { const e = xml.indexOf(">", lt + 2); if (e < 0) return; i = e + 1; continue; }
    const gt = xml.indexOf(">", lt + 1);
    if (gt < 0 || gt - lt > 20_000) return;
    const body = xml.slice(lt + 1, gt);
    i = gt + 1;
    if (body[0] === "/") { yield { kind: "close", name: body.slice(1).trim(), attrs: {}, text: "" }; continue; }
    const self = body.endsWith("/");
    const m = /^([\w:.-]+)/.exec(body);
    if (!m) continue;
    yield { kind: self ? "self" : "open", name: m[1], attrs: attrs(body.slice(m[1].length, self ? -1 : undefined)), text: "" };
  }
}

/** Local part of a prefixed name: "w:p" -> "p". */
export const local = (name: string) => name.slice(name.indexOf(":") + 1);
