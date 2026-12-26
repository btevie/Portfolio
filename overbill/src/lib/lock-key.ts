// Kept free of imports from the audit engine, which uses it.
import { normalizeDescription } from "./audit/normalize";

/** Words that change from one month's bill to the next: months, periods, years and reference numbers. */
const PERIOD = /^(?:jan(?:uary|uari)?|feb(?:ruary|ruari)?|mar(?:ch)?|maart|mrt|apr(?:il)?|may|mei|june?|juni|july?|juli|aug(?:ust|ustus)?|sep(?:t|tember)?|o[ck]t(?:ober)?|nov(?:ember)?|dec(?:ember)?|q[1-4]|week|wk|month|maand|periode|period|\d+(?:[./-]\d+)*|#\S+)$/i;

/**
 * The part of a line's description that stays the same next time: period words and numbers are taken off both ends only,
 * so what is left is still a piece of the original text.
 */
export function lockMatch(description: string): string {
  const words = description.trim().split(/\s+/);
  const loose = (w: string) => PERIOD.test(w.replace(/^[([{]+|[)\]},.:;]+$/g, "")) || /^[-–—|/]$/.test(w);
  let from = 0, to = words.length;
  while (from < to && loose(words[from])) from++;
  while (to > from && loose(words[to - 1])) to--;
  const kept = words.slice(from, to).join(" ").replace(/[([{,:;-]+$/, "").trim();
  return kept.length >= 3 ? kept : description.trim();
}

/** Two descriptions are the same locked item when what stays the same about them is equal. A longer item name is a different item. */
export const lockKey = (description: string): string => normalizeDescription(lockMatch(description));
