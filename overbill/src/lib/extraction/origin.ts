import { cleanText } from "./sanitize";
import { markSource } from "./source-marks";
import type { ExtractedInvoice } from "./types";
import type { BillOrigin } from "../types";
import { printedDoubts } from "../../quant/detect/ocrInterval";

const MAX_SNIPPETS = 12, MAX_SNIPPET_CHARS = 160, MAX_LINE_SNIPPETS = 4;

/**
 * Where each read value came from: the file name and, for each value found in the text, the one line of the bill it was read from.
 * Only those lines are kept (not the whole text), and only on this device with the bill. Values not found in the text are simply absent.
 */
export function buildOrigin(e: ExtractedInvoice, fileName: string): BillOrigin | undefined {
  const file = cleanText(fileName, 120);
  const snippets: BillOrigin["snippets"] = [];
  if (e.rawText) {
    const text = e.rawText;
    const { segments } = markSource(text, e);
    let at = 0, lineSnippets = 0;
    const seen = new Set<string>();
    for (const s of segments) {
      const start = at; at += s.text.length;
      if (!s.field || snippets.length >= MAX_SNIPPETS) continue;
      const from = text.lastIndexOf("\n", start - 1) + 1, nl = text.indexOf("\n", at), to = nl === -1 ? text.length : nl;
      const line = cleanText(text.slice(from, to), MAX_SNIPPET_CHARS);
      const isLine = s.field.startsWith("Line ");
      if (!line || seen.has(`${s.field}|${line}`) || (isLine && lineSnippets >= MAX_LINE_SNIPPETS)) continue;
      seen.add(`${s.field}|${line}`);
      if (isLine) lineSnippets += 1;
      snippets.push({ field: s.field, text: line });
    }
    // Figures printed with look-alike characters, kept as printed (see quant/detect/ocrInterval).
    for (const d of printedDoubts(text, e.lines.map((l) => l.description))) snippets.push({ field: d.field, text: cleanText(d.text, MAX_SNIPPET_CHARS) });
  }
  if (!file && snippets.length === 0) return undefined;
  return { file, ...(e.method && e.method !== "mock-demo" ? { read: e.method } : {}), snippets };
}
