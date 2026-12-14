/**
 * CSV cell writer for everything Overbill exports. A cell that starts with = + - @ (or a tab / carriage return) is
 * run as a formula by Excel, Sheets and Numbers, and vendor names and line descriptions come from documents the user
 * did not write. Such cells get a leading apostrophe. Plain numbers (including negatives) are left alone so
 * amounts stay numeric.
 */
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/** Control characters out and a leading apostrophe on anything a spreadsheet would run as a formula. Quoting is left to the caller. */
export function neutralizeCell(value: string | number | null | undefined): string {
  // NUL and other control characters corrupt spreadsheets; half of a surrogate pair is not valid Unicode.
  let s = (value === null || value === undefined ? "" : String(value)).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(/\p{Surrogate}/gu, "\ufffd");
  // Leading spaces/control characters and full-width look-alikes (＝ ＋ － ＠) are also read as formulas by some spreadsheets.
  if (!PLAIN_NUMBER.test(s) && /^[\s\u0000-\u001f\u200b-\u200f\ufeff]*[=+\-@|\uff1d\uff0b\uff0d\uff20\t\r]/.test(s)) s = `'${s}`;
  return s;
}

export function safeCsvCell(value: string | number | null | undefined): string {
  const s = neutralizeCell(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const safeCsvRow = (cells: (string | number | null | undefined)[]) => cells.map(safeCsvCell).join(",");
