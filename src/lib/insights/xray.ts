import { normalizeDescription } from "../audit/normalize";
import type { InvoiceLineItem } from "../types";

/** Position as fractions of the page (0–1), so it survives any zoom. */
export interface Box { page: number; x: number; y: number; w: number; h: number }
export interface Row { text: string; box: Box }

/** Matches each invoice line to the row of the document that holds its description (and preferably its amount). Each row is used once, so repeated lines get separate boxes. */
export function matchLines(rows: Row[], lines: InvoiceLineItem[]): Record<string, Box> {
  const used = new Set<number>();
  const out: Record<string, Box> = {};
  const digits = (s: string) => s.replace(/\D/g, "");
  for (const line of lines) {
    const want = normalizeDescription(line.description);
    if (want.length < 3) continue;
    const hits = rows.map((r, i) => ({ r, i })).filter(({ r, i }) => !used.has(i) && normalizeDescription(r.text).includes(want));
    const hit = hits.find(({ r }) => digits(r.text).includes(digits(line.total))) ?? hits[0];
    if (hit) { used.add(hit.i); out[line.id] = hit.r.box; }
  }
  return out;
}
