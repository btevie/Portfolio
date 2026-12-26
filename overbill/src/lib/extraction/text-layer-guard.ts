import { canonicalizeText, hasSuspiciousHidden } from "./sanitize";
/**
 * What a PDF's text layer can hide. The page a person sees and the text a reader extracts are two different things, and an invoice can be
 * made to say one thing to each. This looks at the extracted items (position, size, characters) for the ways that is done:
 *   hidden       digits drawn in invisible mode (render mode 3) or in white/near-white ink, from the page's drawing operators
 *   overlay      two different figures drawn on the same spot, so one is read and the other is seen
 *   tiny         digits in a font too small to see
 *   offpage      digits placed outside the page
 *   invisible    zero-width, bidi or control characters inside a figure
 *   lookalike    digits from another script, or letters standing in for digits, inside a figure
 *   unstable     a figure whose value depends on how it is read: split across items with a doubtful gap, or "1.234"
 * Colour is not in the text items, so `scanOperators` reads it from the page's drawing operators. It assumes a white page: light text on a dark fill is not judged.
 * Pure and deterministic: same items, same risks, same order. Never changes the text it reports on.
 */
export interface LayerItem { str: string; x: number; y: number; w: number; h: number; page: number; pageW?: number; pageH?: number }
export type RiskKind = "hidden" | "overlay" | "tiny" | "offpage" | "invisible" | "lookalike" | "unstable";
export interface LayerRisk { kind: RiskKind; page: number; text: string; level: "high" | "medium"; note: string }

export const MAX_RISKS = 20, TINY_PT = 2;
const HAS_DIGIT = /\d/;
const INVISIBLE = /[­؜᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]/;
const ND = /\p{Nd}/u;
const foreignDigit = (s: string) => ND.test(s.replace(/[0-9]/g, ""));
const AMOUNTISH = /[\p{Nd}][\p{Nd}.,' ]*[\p{Nd}]|[\p{Nd}]/u;
const snip = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 40);
/** One whitespace-separated token made only of digits, separators and the letters that pass for digits, with at least two real digits and one stand-in. */
const lookalikeToken = (str: string): boolean => str.split(/\s+/).some((t) => /^[\d.,OoIlSBZ]{3,}$/.test(t) && (t.match(/\d/g)?.length ?? 0) >= 2 && /[OoIlSBZ]/.test(t));

/** A figure written as "1.234" or "1,234": one thousand two hundred thirty-four, or one and 234 thousandths, depending on the country. */
export const ambiguousAmounts = (text: string): string[] => [...new Set([...text.matchAll(/(?<![\d.,])\d{1,3}[.,]\d{3}(?![\d.,])/g)].map((m) => m[0]))];

export function scanTextLayer(items: readonly LayerItem[]): LayerRisk[] {
  const out: LayerRisk[] = [], seen = new Set<string>();
  const add = (r: LayerRisk) => { const k = `${r.kind}|${r.page}|${r.text}`; if (out.length < MAX_RISKS && !seen.has(k)) { seen.add(k); out.push(r); } };

  const withDigits: LayerItem[] = [];
  for (const it of items) {
    if (!it.str) continue;
    const digits = HAS_DIGIT.test(it.str) || foreignDigit(it.str);
    if (INVISIBLE.test(it.str) && (digits || AMOUNTISH.test(it.str))) add({ kind: "invisible", page: it.page, text: snip(it.str.replace(INVISIBLE, "·")), level: "high", note: "A figure on this page contains hidden characters. What is shown may not be what is read." });
    if (foreignDigit(it.str)) add({ kind: "lookalike", page: it.page, text: snip(it.str), level: "high", note: "A figure uses digits from another alphabet that look like ordinary ones." });
    else if (lookalikeToken(it.str)) add({ kind: "lookalike", page: it.page, text: snip(it.str), level: "medium", note: "A figure has letters (O, l, I, S, B, Z) standing where a digit would be." });
    if (!digits) continue;
    if (it.h > 0 && it.h < TINY_PT) add({ kind: "tiny", page: it.page, text: snip(it.str), level: "high", note: `Figures in a ${it.h.toFixed(1)} pt font cannot be seen on the page.` });
    if (it.pageW && it.pageH && (it.x + it.w < -1 || it.x > it.pageW + 1 || it.y < -1 || it.y > it.pageH + 1)) add({ kind: "offpage", page: it.page, text: snip(it.str), level: "high", note: "A figure sits outside the visible page." });
    withDigits.push(it);
  }

  // Overlay: two different digit strings starting within 3 points of each other on the same page. Sorted by page then height, so only near neighbours are compared.
  const byPos = [...withDigits].sort((p, q) => p.page - q.page || p.y - q.y || p.x - q.x);
  for (let i = 0; i < byPos.length; i++) {
    for (let j = i + 1; j < byPos.length && byPos[j].page === byPos[i].page && byPos[j].y - byPos[i].y < 3; j++) {
      const a = byPos[i], o = byPos[j];
      if (Math.abs(o.x - a.x) < 3 && o.str.trim() !== a.str.trim()) add({ kind: "overlay", page: o.page, text: `${snip(a.str)} / ${snip(o.str)}`, level: "high", note: "Two different figures are drawn on the same spot, so what is seen and what is read can differ." });
    }
  }

  // Unstable: figures on one baseline, one item ending in a digit and the next starting with one, with a gap that is neither touching nor a clear space.
  const lines = new Map<string, LayerItem[]>();
  for (const it of items) if (it.str && /\d/.test(it.str)) { const k = `${it.page}|${Math.round(it.y)}`; const l = lines.get(k); if (l) l.push(it); else lines.set(k, [it]); }
  for (const l of lines.values()) {
    const s = [...l].sort((a, b) => a.x - b.x);
    for (let i = 1; i < s.length; i++) {
      const a = s[i - 1], b = s[i], size = Math.max(a.h, b.h, 1), gap = b.x - (a.x + a.w);
      if (/\d$/.test(a.str) && /^[\d]/.test(b.str) && gap > 0.12 * size && gap < 0.45 * size) add({ kind: "unstable", page: a.page, text: `${snip(a.str)}|${snip(b.str)}`, level: "medium", note: "A figure is split with a gap that is neither touching nor a clear space, so it could be read as one number or two." });
    }
  }
  return out;
}

/** The wording a reviewer sees. Empty when there is nothing to say. */
export function layerNotes(risks: readonly LayerRisk[]): string[] {
  const hi = risks.filter((r) => r.level === "high"), lo = risks.length - hi.length;
  return [...hi.slice(0, 3).map((r) => `Check this first: page ${r.page}, "${r.text}". ${r.note}`), ...(lo ? [`${lo} other figure${lo === 1 ? "" : "s"} could be read more than one way. Compare with the printed page.`] : [])];
}

/** The pdf.js operator numbers this file needs (`pdfjs.OPS`), passed in so the scan stays pure and testable. */
export interface OpCodes { save: number; restore: number; setFillRGBColor: number; setTextRenderingMode: number; showText: number; showSpacedText: number; nextLineShowText: number; nextLineSetSpacingShowText: number }

const lightInk = (hex: unknown): boolean => {
  const m = typeof hex === "string" ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex) : null;
  return !!m && [m[1], m[2], m[3]].every((c) => parseInt(c, 16) >= 0xf0);
};
const glyphText = (arg: unknown): string => {
  const list = Array.isArray(arg) ? arg : [];
  return list.map((g) => (g && typeof g === "object" && "unicode" in g ? String((g as { unicode: unknown }).unicode ?? "") : "")).join("");
};

/** Digits shown in invisible mode or in white ink on one page. Reads the drawing operators in order, tracking colour and render mode across save/restore. */
export function scanOperators(page: number, fnArray: ArrayLike<number>, argsArray: ArrayLike<unknown>, ops: OpCodes): LayerRisk[] {
  const out: LayerRisk[] = [], stack: { fill: unknown; mode: number }[] = [];
  let fill: unknown = "#000000", mode = 0;
  for (let i = 0; i < fnArray.length && out.length < MAX_RISKS; i++) {
    const f = fnArray[i], a = argsArray[i];
    if (f === ops.save) stack.push({ fill, mode });
    else if (f === ops.restore) { const t = stack.pop(); if (t) ({ fill, mode } = t); }
    else if (f === ops.setFillRGBColor) fill = Array.isArray(a) ? a[0] : fill;
    else if (f === ops.setTextRenderingMode) mode = Array.isArray(a) && typeof a[0] === "number" ? a[0] : mode;
    else if (f === ops.showText || f === ops.showSpacedText || f === ops.nextLineShowText || f === ops.nextLineSetSpacingShowText) {
      const arg = Array.isArray(a) ? (f === ops.showSpacedText ? (a[0] as unknown[]).filter((x) => typeof x !== "number").flat() : f === ops.nextLineSetSpacingShowText ? a[2] : a[0]) : null;
      const text = glyphText(arg);
      // pdf.js drops these from the text it extracts, so the drawing operators are the only place they can still be seen.
      if (hasSuspiciousHidden(text)) out.push({ kind: "invisible", page, text: snip(canonicalizeText(text)), level: "high", note: "This text was drawn with hidden characters that change or split what you see. Compare it with the printed page." });
      if (!HAS_DIGIT.test(text)) continue;
      if (mode === 3) out.push({ kind: "hidden", page, text: snip(text), level: "high", note: "These figures are in the file but drawn invisibly, so they are read but never seen." });
      else if (lightInk(fill)) out.push({ kind: "hidden", page, text: snip(text), level: "high", note: "These figures are drawn in white, so they are read but not seen on a white page." });
    }
  }
  return out;
}
