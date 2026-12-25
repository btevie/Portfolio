/**
 * Checks on a picture or scan before its figures are trusted. "retake": not worth reading. "hold": read it, but the person checks
 * every figure. A browser photo carries no dependable DPI, so it is estimated from the long side against an 11 inch page:
 * a receipt or a cropped screenshot reads lower than it really is, which only ever adds a check.
 */
export const PAGE_INCHES = 11;
export const RETAKE_LONG_SIDE = 400;
export const HOLD_DPI = 90;
export const HOLD_SKEW_DEG = 5;
export const HOLD_CONTRAST = 70;
export const HOLD_SHARPNESS = 60;

export const SCAN_HOLD_DPI = 150;

/** The real resolution of a scan: the largest picture's pixels against the page it covers (PDF points, 72 to the inch). */
export function scanDpi(images: readonly { w: number; h: number }[], pageW: number, pageH: number): number | undefined {
  const long = Math.max(pageW, pageH) / 72, short = Math.min(pageW, pageH) / 72;
  if (!images.length || !(short > 0)) return undefined;
  return Math.round(Math.max(...images.map((i) => Math.max(Math.max(i.w, i.h) / long, Math.min(i.w, i.h) / short))));
}

export interface CaptureReason { decision: "retake" | "hold"; code: "dpi" | "skew" | "contrast" | "blur"; why: string }

export const estimatedDpi = (longSide: number): number => Math.round(longSide / PAGE_INCHES);

export function assessCapture(c: { sharpness: number; contrast: number; skew: number; longSide: number }): CaptureReason[] {
  const out: CaptureReason[] = [];
  if (c.longSide < RETAKE_LONG_SIDE) out.push({ decision: "retake", code: "dpi", why: `the picture is only ${c.longSide} pixels on its long side` });
  else if (estimatedDpi(c.longSide) < HOLD_DPI) out.push({ decision: "hold", code: "dpi", why: "the photo is small" });
  if (c.sharpness < HOLD_SHARPNESS) out.push({ decision: "hold", code: "blur", why: "it is soft or blurred" });
  if (c.contrast < HOLD_CONTRAST) out.push({ decision: "hold", code: "contrast", why: "the print is faint" });
  if (Math.abs(c.skew) >= HOLD_SKEW_DEG) out.push({ decision: "hold", code: "skew", why: "the page is tilted" });
  return out;
}

export const retakeMessage = (reasons: readonly CaptureReason[]): string | null => {
  const why = reasons.filter((r) => r.decision === "retake").map((r) => r.why);
  return why.length ? `Retake needed: ${why.join(", ")}. Move closer so the page fills the frame, in good light.` : null;
};

/** Pages of a PDF with no selectable text while other pages have it: those pages were not read at all. */
export function textlessPages(pages: readonly string[]): number[] {
  const empty = pages.flatMap((p, i) => (p.replace(/\s/g, "").length < 5 ? [i + 1] : []));
  return empty.length === pages.length ? [] : empty;
}
