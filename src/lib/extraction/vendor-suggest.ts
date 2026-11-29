import { normalizeVendor } from "../audit/normalize";

/** Common utilities and telecoms, so a scan of a well-known bill can be matched even before that vendor has been added. */
export const KNOWN_UTILITIES = [
  "Hong Kong and China Gas Company Limited", "CLP Power Hong Kong Limited", "The Hongkong Electric Company, Limited",
  "Vattenfall", "Eneco", "Essent", "Ziggo", "KPN", "Odido", "Vodafone", "Orange", "Telefónica", "British Gas", "Octopus Energy", "E.ON", "EDF",
] as const;

/** Repeated neighbouring words are a classic scan artefact ("Hong Kong Kong", "and and"); keep one. */
export function collapseRepeatedWords(name: string): string {
  const words = name.trim().split(/\s+/);
  return words.filter((w, i) => i === 0 || w.toLowerCase() !== words[i - 1].toLowerCase()).join(" ");
}

function distance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0]; prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

const STOP = new Set(["and", "the", "of", "co"]);
const tokens = (n: string) => normalizeVendor(collapseRepeatedWords(n)).split(" ").filter((t) => t && !STOP.has(t));
const tokenMatch = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && distance(a, b) <= (Math.max(a.length, b.length) >= 7 ? 2 : 1));

/** How much of the scanned name is explained by the known name (0..1), plus how much of the known name it covers. */
function score(scanned: string[], known: string[]) {
  const free = [...known];
  let hit = 0;
  for (const t of scanned) {
    const k = free.findIndex((x) => tokenMatch(t, x));
    if (k >= 0) { hit++; free.splice(k, 1); }
  }
  return { explained: scanned.length ? hit / scanned.length : 0, covered: known.length ? hit / known.length : 0, hit };
}

/**
 * A closer, known spelling of a scanned vendor name, or null. Never changes anything by itself: the person is shown the
 * suggestion and chooses. Returns null when the name already matches a known vendor exactly (after normalising).
 */
export function suggestVendor(scannedName: string, knownNames: readonly string[]): string | null {
  const scanned = tokens(scannedName);
  if (scanned.length === 0) return null;
  const key = normalizeVendor(collapseRepeatedWords(scannedName));
  let best: { name: string; s: number } | null = null;
  for (const name of new Set(knownNames)) {
    if (normalizeVendor(name) === key) return null;
    const k = tokens(name);
    const { explained, covered, hit } = score(scanned, k);
    if (hit < Math.min(2, k.length) || explained < 0.75 || covered < 0.4) continue;
    const s = explained + covered;
    if (!best || s > best.s) best = { name, s };
  }
  return best?.name ?? null;
}
