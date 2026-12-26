/**
 * Plain-language help for a file that cannot be read. Two jobs, both pure and on this device:
 *  1. `preflightBytes` spots the cheap, certain problems (empty, too big, password-locked PDF) before any reader runs.
 *  2. `explain` turns whatever a reader or validator said into what happened, what to do, and which recovery buttons to show.
 */
export type FixAction = "remove" | "paste" | "retry";
export type ProblemCode = "empty" | "too-big" | "locked" | "scan" | "too-long" | "damaged" | "unsupported" | "unknown";
export interface Problem { code: ProblemCode; /** What happened, as the reader said it. */ message: string; /** What to do next. */ fix: string; actions: FixAction[] }

const latin1 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return s; };

/** A PDF names its password lock as /Encrypt in the trailer or cross-reference dictionary, near the end (or start, if linearized). */
export function isLockedPdf(head: Uint8Array, tail: Uint8Array): boolean {
  return /\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(latin1(head)) || /\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(latin1(tail));
}

/** The first certain problem with a file, or null. `head` and `tail` are its first and last few KB. */
export function preflightBytes(f: { name: string; size: number }, head: Uint8Array, tail: Uint8Array, maxBytes: number): string | null {
  if (f.size === 0) return `"${f.name}" is empty.`;
  if (f.size > maxBytes) return `"${f.name}" is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`;
  if (/\.pdf$/i.test(f.name) && isLockedPdf(head, tail)) return `"${f.name}" is password-protected.`;
  return null;
}

const PASTE_OR_CSV = "Or paste the bill's text, or add it as a CSV.";

export function explain(raw: string): Problem {
  const message = raw.trim() || "This file could not be read.";
  const p = (code: ProblemCode, fix: string, actions: FixAction[]): Problem => ({ code, message, fix, actions });
  if (/password|encrypt|locked/i.test(message)) return p("locked", `Open it with its password, save or print a copy without one, then add that copy. ${PASTE_OR_CSV}`, ["remove", "paste"]);
  if (/is empty/i.test(message)) return p("empty", "It may not have finished downloading or saving. Download or export it again, then add it.", ["remove"]);
  if (/larger than|too large|too big/i.test(message)) return p("too-big", "Export the bill as a smaller PDF, or photograph the page instead. " + PASTE_OR_CSV, ["remove", "paste"]);
  if (/more than \d+ pages|holds \d+ invoices/i.test(message)) return p("too-long", "Export just the invoice pages, or paste the invoice text so no line is missed.", ["remove", "paste"]);
  if (/no selectable text|looks like a scan|no amounts could be matched|photo was read|could not read the (?:photo|image|scan)|unreadable|too blurry|too dark/i.test(message)) return p("scan", "Retake the photo straighter, closer and in good light, or use the original PDF. " + PASTE_OR_CSV, ["retry", "paste", "remove"]);
  if (/isn't supported|isn't a type|can't be read\.|can't read|not a (?:real|valid)|doesn't look like a real|damaged|not a ZIP|corrupt|couldn't be opened/i.test(message)) return p(/isn't supported|isn't a type/i.test(message) ? "unsupported" : "damaged", /isn't supported|isn't a type/i.test(message) ? "Use a PDF, photo, spreadsheet, bank file, Word, saved email or ZIP." : "The file is damaged, or is not what its name says. Download it again, or save a fresh copy.", ["remove", "retry"]);
  return p("unknown", "Try again. If it keeps failing, paste the bill's text or add it as a CSV.", ["retry", "paste", "remove"]);
}
