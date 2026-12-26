/**
 * Where each line's figures were read from, and how far each can be trusted. One entry per line, never one verdict for the document.
 * Spans are offsets into the NFC text of the page they were found on. A figure that is not found is "inferred", never given a span.
 */
import type { SourceSpan } from "../grounding/span";
import { detectColumnSwaps, rowCheck } from "../audit/row-verify";
import { OCR_MIN_CONFIDENCE } from "../audit/verified";
import { D, isValidDecimal } from "../audit/money";
import { figure } from "./column-bind";
import type { LineProof, ProofField, ProofTier } from "../types";

export interface ProofSource {
  lines: readonly { description: string; quantity: string; unitPrice: string; total: string }[];
  currency: string;
  /** Page texts when the source is paged, otherwise the whole text read. */
  pages?: readonly string[];
  rawText?: string;
  method?: string;
  ocrConfidence?: number;
}

interface TextLine { text: string; start: number; page: number; order: number; tokens: ReturnType<typeof tokens>; words: Set<string> }

function textLines(pages: readonly string[]): TextLine[] {
  const out: TextLine[] = [];
  pages.forEach((p, n) => {
    let at = 0;
    for (const text of p.normalize("NFC").split("\n")) { out.push({ text, start: at, page: n + 1, order: out.length, tokens: tokens(text), words: words(text) }); at += text.length + 1; }
  });
  return out;
}

const words = (s: string) => new Set(s.normalize("NFC").toLowerCase().match(/\p{L}{3,}/gu) ?? []);
const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;
const tokens = (text: string) => [...text.matchAll(/-?\d[\d.,']*\d|-?\d/g)].map((m) => ({ text: m[0], at: m.index, value: figure(m[0].replace(/'/g, "")) }));
const same = (a: string | null, b: string) => a !== null && isValidDecimal(a) && isValidDecimal(b) && D(a).abs().eq(D(b).abs());

export function lineProofs(e: ProofSource): LineProof[] {
  const paged = !!e.pages?.length;
  const source = textLines(paged ? e.pages! : e.rawText ? [e.rawText] : []);
  const taken = new Set<number>();
  const swapped = new Set(detectColumnSwaps(e.lines, e.currency).filter((s) => s.certain).flatMap((s) => s.rows));
  const shaky = e.method === "ocr" && e.ocrConfidence !== undefined && e.ocrConfidence < OCR_MIN_CONFIDENCE;

  return e.lines.map((l, i): LineProof => {
    const want = words(l.description);
    let best: TextLine | undefined, score = -1;
    for (const s of source) {
      if (taken.has(s.order) || !s.tokens.some((t) => same(t.value, l.total))) continue;
      const got = shared(want, s.words);
      if (got > score) { best = s; score = got; }
    }
    // A row split over two lines or two pages: the name sits just above the figures.
    let named = best && (score > 0 || !want.size) ? best : undefined;
    if (best && !named) named = [...source].reverse().find((s) => s.order < best!.order && best!.order - s.order <= 4 && !taken.has(s.order) && shared(want, s.words) > 0);
    // Figures whose line says nothing about this item, with the name nowhere near, are another row that happens to cost the same.
    if (best && !named && want.size && best.words.size) best = undefined;
    if (best) taken.add(best.order);
    if (named) taken.add(named.order);

    const span = (s: TextLine, at: number, length: number): SourceSpan => ({ text: s.text.slice(at, at + length), start: s.start + at, end: s.start + at + length, ...(paged ? { page: s.page } : {}) });
    const fields: LineProof["fields"] = {
      description: named ? { tier: "read", span: span(named, 0, named.text.length) } : { tier: source.length ? "inferred" : "read" },
      quantity: { tier: "inferred" }, unitPrice: { tier: "inferred" }, total: { tier: "inferred" },
    };
    // Right to left: the total is printed last, the unit price before it, the quantity before that.
    let limit = Infinity;
    const found = best?.tokens ?? [];
    for (const f of ["total", "unitPrice", "quantity"] as const) {
      const hit = [...found].reverse().find((t) => t.at < limit && same(t.value, l[f]));
      if (hit) { fields[f] = { tier: "read", span: span(best!, hit.at, hit.text.length) }; limit = hit.at; }
      else if (!source.length) fields[f] = { tier: "read" };
    }
    const math = rowCheck(l, e.currency).ok;
    if (!math || swapped.has(i)) for (const f of ["quantity", "unitPrice", "total"] as const) fields[f] = { ...fields[f], tier: "conflict" };

    const tiers: ProofTier[] = (Object.keys(fields) as ProofField[]).map((f) => fields[f].tier);
    const confidence = tiers.includes("conflict") || fields.total.tier !== "read" ? "low" : tiers.includes("inferred") || shaky ? "medium" : "high";
    return { line: i, confidence, fields, ...(best ? { source: best.text.trim().slice(0, 160) } : {}), ...(paged && best ? { page: best.page } : {}) };
  });
}
