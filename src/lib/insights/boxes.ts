import type { Invoice, InvoiceLineItem, SourceBox } from "../types";
import { matchLines, type Row } from "./xray";

const MAX_PAGE = 100;
const frac = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;

export function validBox(b: unknown): b is SourceBox {
  if (!b || typeof b !== "object") return false;
  const x = b as Record<string, unknown>;
  return Number.isInteger(x.page) && (x.page as number) >= 1 && (x.page as number) <= MAX_PAGE && [x.x, x.y, x.w, x.h].every(frac) && (x.w as number) > 0 && (x.h as number) > 0;
}

/** Keeps a box inside its page. Null when nothing of it is left. */
export function clampBox(b: SourceBox): SourceBox | null {
  const x = Math.min(1, Math.max(0, b.x)), y = Math.min(1, Math.max(0, b.y));
  const fit = (at: number, start: number, size: number) => (at === start && start + size <= 1 ? size : Math.min(1, start + size) - at); // untouched sizes stay exact
  const out = { page: b.page, x, y, w: fit(x, b.x, b.w), h: fit(y, b.y, b.h) };
  return validBox(out) ? out : null;
}

/** Boxes for the lines that can be found on the document's rows. */
export function locateLines(rows: Row[], lines: InvoiceLineItem[]): Record<string, SourceBox> {
  const out: Record<string, SourceBox> = {};
  for (const [id, raw] of Object.entries(matchLines(rows, lines))) { const b = clampBox(raw); if (b) out[id] = b; }
  return out;
}

export const storedBoxes = (inv: Invoice): Record<string, SourceBox> => Object.fromEntries(inv.lineItems.flatMap((l) => (l.box ? [[l.id, l.box]] : [])));

/** The pixel rectangle to cut out of a rendered page: the full text row with some breathing room, so the figures stay readable in context. */
export function cropRect(box: SourceBox, width: number, height: number) {
  const padY = box.h * 0.9, padX = 0.03;
  const x0 = Math.max(0, box.x - padX), x1 = Math.min(1, box.x + box.w + padX), y0 = Math.max(0, box.y - padY), y1 = Math.min(1, box.y + box.h + padY);
  const sx = Math.floor(x0 * width), sy = Math.floor(y0 * height);
  const sw = Math.max(1, Math.ceil(x1 * width) - sx), sh = Math.max(1, Math.ceil(y1 * height) - sy);
  return { sx, sy, sw, sh, mark: { x: box.x * width - sx, y: box.y * height - sy, w: box.w * width, h: box.h * height } };
}
