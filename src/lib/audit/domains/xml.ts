/** A small, safe XML reader for invoices. No DTDs or entities are ever expanded (no XXE, no entity bombs), and size and depth are capped. */
export interface XNode { name: string; attrs: Record<string, string>; text: string; children: XNode[] }

export const MAX_XML_CHARS = 2_000_000;
const MAX_DEPTH = 64;
const MAX_NODES = 60_000, MAX_ATTRS = 32;
/** Zero-width and direction-changing characters: removed from every value, so "NL91\u200BABNA" reads as "NL91ABNA" and cannot hide a second account number. */
const FORMAT_CHARS = /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
const local = (n: string) => n.slice(n.indexOf(":") + 1);
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) => s.replace(FORMAT_CHARS, "").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === "#") { const c = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(c) && c > 8 && c < 0x10ffff ? String.fromCodePoint(c) : ""; }
  return ENT[e.toLowerCase()] ?? m;
});

export function parseXml(src: string): XNode {
  if (src.length > MAX_XML_CHARS) throw new Error("This XML file is too large to read safely.");
  const text = src.replace(/^﻿/, "");
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("This XML declares a DTD or entities, which Overbill never expands. A real e-invoice does not need them.");
  const root: XNode = { name: "#root", attrs: {}, text: "", children: [] };
  const stack: XNode[] = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null, last = 0, nodes = 0;
  while ((m = re.exec(text))) {
    if (m.index !== last) throw new Error("The XML is not well formed.");
    last = re.lastIndex;
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1].replace(FORMAT_CHARS, "");
    else if (m[2] !== undefined) {
      if (stack.length < 2 || local(top.name) !== local(m[2])) throw new Error("The XML is not well formed (a tag is closed out of order).");
      stack.pop();
    } else if (m[3] !== undefined) {
      const attrs: Record<string, string> = {};
      for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[local(a[1])] = decode(a[2] ?? a[3] ?? "");
      if (++nodes > MAX_NODES) throw new Error("This XML has too many elements to read safely.");
      if (Object.keys(attrs).length > MAX_ATTRS) throw new Error("An XML element has too many attributes to read safely.");
      if (/^include$/i.test(local(m[3])) && (m[3].includes(":") || "href" in attrs || /xinclude/i.test(m[0]))) throw new Error("This XML asks to pull in other files (XInclude), which Overbill never does.");
      const n: XNode = { name: local(m[3]), attrs, text: "", children: [] };
      top.children.push(n);
      if (!m[5]) { if (stack.length > MAX_DEPTH) throw new Error("The XML is nested too deeply."); stack.push(n); }
    } else if (m[6] !== undefined) top.text += decode(m[6]);
  }
  if (last !== text.length || stack.length !== 1) throw new Error("The XML is not well formed.");
  const el = root.children[0];
  if (!el || root.children.length !== 1) throw new Error("The XML has no single root element.");
  return el;
}

/** First descendant reached by following `path` (local names). */
export function pick(n: XNode | undefined, ...path: string[]): XNode | undefined {
  let cur = n;
  for (const p of path) { cur = cur?.children.find((c) => c.name === p); if (!cur) return undefined; }
  return cur;
}
export const pickAll = (n: XNode | undefined, ...path: string[]): XNode[] => {
  if (!n) return [];
  const [head, ...rest] = path;
  const hit = n.children.filter((c) => c.name === head);
  return rest.length ? hit.flatMap((c) => pickAll(c, ...rest)) : hit;
};
export const txt = (n: XNode | undefined, ...path: string[]): string | undefined => { const t = pick(n, ...path)?.text.trim(); return t === "" ? undefined : t; };
