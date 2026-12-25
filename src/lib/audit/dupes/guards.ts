/** What tells two charges apart, or shows they cannot be told apart. Shared by every duplicate check. Pure. */
import { foldConfusables } from "../../../security/text-guard";
import { normalizeDescription, normalizeVendor } from "../normalize";

const MONTH = /^(jan|january|januari|feb|february|februari|mar|march|maart|mrt|apr|april|may|mei|jun|june|juni|jul|july|juli|aug|august|augustus|sep|sept|september|oct|okt|october|oktober|nov|november|dec|december)$/;

/** Numbers and months: "week 22" and "week 23", "March" and "April". Different marks mean different charges. */
export const marksOf = (texts: string[]): string =>
  [...new Set(texts.flatMap((t) => normalizeDescription(t).split(" ")).filter((w) => /\d/.test(w) || MONTH.test(w)))].sort().join(" ");

/** Words that look or read alike but name different things. */
const OPPOSITES = [["onboarding", "offboarding"], ["north", "south"], ["east", "west"], ["inbound", "outbound"], ["import", "export"], ["install", "removal"], ["install", "uninstall"], ["delivery", "pickup"], ["collection", "delivery"], ["outward", "return"], ["front", "rear"], ["upload", "download"], ["noord", "zuid"], ["oost", "west"], ["heen", "terug"]];

export function opposed(a: string, b: string): boolean {
  const x = new Set(normalizeDescription(a).split(" ")), y = new Set(normalizeDescription(b).split(" "));
  return OPPOSITES.some(([p, q]) => (x.has(p) && !x.has(q) && y.has(q) && !y.has(p)) || (x.has(q) && !x.has(p) && y.has(p) && !y.has(q)));
}

/** "12-3" and "1-23" lose their separators to the same key; the digit groups show they are different numbers. */
export function groupsClash(a: string, b: string): boolean {
  const groups = (n: string) => (n.match(/\d+/g) ?? []).map((g) => g.replace(/^0+(?=\d)/, ""));
  const x = groups(a), y = groups(b);
  return x.length >= 2 && x.length === y.length && x.join("|") !== y.join("|");
}

/** Digit groups alone, for "INV-2026-0042" against "2026-42". Null unless there is enough to identify a bill. */
export function digitKey(n: string): string | null {
  const g = (n.match(/\d+/g) ?? []).map((x) => x.replace(/^0+(?=\d)/, ""));
  return g.length >= 2 && g.join("").length >= 5 ? g.join("|") : null;
}

const MORE_SUFFIXES = /(?:\s(?:nv|bv|bvba|vof|pty|sarl|srl|sas|oy|ab|aps|kft|spa|llp|ltda))+$/;
/** The vendor key duplicate checks use on top of the usual one: look-alike letters folded and more company endings dropped. */
const TWIN_CACHE = new Map<string, string>();
export function vendorTwinKey(name: string): string {
  let hit = TWIN_CACHE.get(name);
  if (hit === undefined) { if (TWIN_CACHE.size >= 5_000) TWIN_CACHE.clear(); TWIN_CACHE.set(name, (hit = twinKey(name))); }
  return hit;
}
function twinKey(name: string): string {
  const key = normalizeVendor(foldConfusables(name)).replace(/&/g, " ");
  return key.replace(MORE_SUFFIXES, "").replace(/\s+/g, " ").trim() || key;
}
