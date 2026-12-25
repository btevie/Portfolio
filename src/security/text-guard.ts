import { canonicalizeText, INVISIBLE_CLASS } from "../lib/extraction/sanitize";

/**
 * Look-alike and invisible text. Bidirectional overrides and zero-width characters are removed (see `stripInvisible`).
 * Letters from another script that look like Latin ones (Cyrillic "а", Greek "ο") are only reported or folded, never silently
 * accepted: a vendor named "Аpple" is not "Apple".
 */
const BIDI_OR_ZERO = new RegExp(`[${INVISIBLE_CLASS}]`, "gu");
const ANY_HIDDEN = new RegExp(`[${INVISIBLE_CLASS}]`, "u");
export const hasInvisible = (s: string) => ANY_HIDDEN.test(s);
/** Removes bidirectional controls and zero-width characters only; everything else is kept as it is. */
export const stripInvisible = (s: string): string => s.replace(BIDI_OR_ZERO, "");
export const hasBidiOverride = (s: string) => /[‪-‮⁦-⁩]/.test(s);

/** The common Cyrillic and Greek letters that are drawn like Latin ones. */
const CONFUSABLE: Record<string, string> = {
  а: "a", в: "b", с: "c", е: "e", к: "k", м: "m", н: "h", о: "o", р: "p", т: "t", у: "y", х: "x", і: "i", ј: "j", ѕ: "s", ԁ: "d", ԛ: "q", ԝ: "w",
  А: "A", В: "B", С: "C", Е: "E", Н: "H", І: "I", Ј: "J", К: "K", М: "M", О: "O", Р: "P", Ѕ: "S", Т: "T", Х: "X", У: "Y",
  α: "a", ε: "e", ι: "i", ο: "o", ρ: "p", ν: "v", τ: "t", υ: "u", χ: "x", Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
};
/** The text as a reader would see it, with look-alike letters turned into the Latin ones they imitate. For comparing, not for display. */
export const foldConfusables = (s: string): string => [...stripInvisible(s).normalize("NFKC")].map((c) => CONFUSABLE[c] ?? c).join("");

/** A word that mixes Latin letters with Cyrillic or Greek ones. Whole words in another script are normal and not flagged. */
export function mixedScriptWords(s: string): string[] {
  return stripInvisible(s).normalize("NFKC").split(/[\s\-_./,@:]+/).filter((w) => /\p{Script=Latin}/u.test(w) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(w));
}
/** Text that is Latin-looking only after folding, but is not Latin as written: a whole-word imitation ("аррӏе"). */
export function imitatesLatin(word: string): boolean {
  const w = stripInvisible(word);
  return /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(w) && !/\p{Script=Latin}/u.test(w) && foldConfusables(w) !== w && /^[\x20-\x7e]+$/.test(foldConfusables(w));
}

export interface TextRisk { invisible: boolean; bidiOverride: boolean; mixedScript: string[]; clean: string }
/** One look at a piece of untrusted text: what was hidden in it, and the version that is safe to show. */
export const inspectText = (s: string): TextRisk => ({ invisible: hasInvisible(s), bidiOverride: hasBidiOverride(s), mixedScript: mixedScriptWords(s), clean: canonicalizeText(s) });
