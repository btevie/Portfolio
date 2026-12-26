/**
 * Level 17: the same merchant under slightly different billing names. Deterministic descriptor clean-up and name clustering, then
 * date/amount proximity to find charges billed twice under two names, and one usual charge split into two smaller ones.
 * Money is integer cents. Pure.
 */
import { stripDescriptor } from "@/lib/audit/descriptor";
import { normalizeVendor } from "@/lib/audit/normalize";

export interface Charge { id: string; vendorId: string; name: string; currency: string; day: number; cents: number }
export interface AliasDuplicate { a: Charge; b: Charge; gapDays: number; exact: boolean }
export interface SplitPair { a: Charge; b: Charge; gapDays: number; sumCents: number; usualCents: number }

/** Words that say how a merchant bills, not who it is. */
const GENERIC = new Set(["www", "payments", "payment", "pay", "billing", "bill", "online", "services", "service", "subscription", "invoice", "help", "b", "v"]);

export function aliasKey(name: string): string {
  const cleaned = name.normalize("NFKC").replace(/\bwww\./gi, " ").replace(/\.(?:com|nl|net|org|io|co\.uk)\b/gi, " ").trim();
  const words = normalizeVendor(stripDescriptor(cleaned).replace(/\*/g, " ")).split(" ");
  // Reference codes (three or more digits in one word) go; short numbers stay, so "Unit 1" and "Unit 2" remain different.
  const kept = words.filter((w) => !GENERIC.has(w) && (w.match(/\d/g)?.length ?? 0) < 3);
  return (kept.length ? kept : words).join(" ");
}

const bigrams = (s: string) => Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2));

/** Same merchant: equal without spaces, a bank-truncated form (8+ characters), or bigram Dice similarity of at least 0.8. */
export function sameMerchant(x: string, y: string): boolean {
  const a = x.replace(/ /g, ""), b = y.replace(/ /g, "");
  if (a === b) return true;
  if (a.replace(/\D/g, "") !== b.replace(/\D/g, "")) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 8 && long.startsWith(short)) return true;
  if (short.length < 6) return false;
  const left = new Map<string, number>();
  for (const g of bigrams(a)) left.set(g, (left.get(g) ?? 0) + 1);
  let common = 0;
  for (const g of bigrams(b)) { const n = left.get(g) ?? 0; if (n > 0) { common++; left.set(g, n - 1); } }
  return 20 * common >= 8 * (a.length - 1 + (b.length - 1));
}

/** Cluster number per name. A key joins a cluster only if it matches every member, so a chain of near-matches cannot merge strangers. */
export function clusterNames(names: string[]): Map<string, number> {
  const keys = new Map(names.map((n) => [n, aliasKey(n)]));
  const groups: string[][] = [], of = new Map<string, number>();
  for (const k of [...new Set(keys.values())].sort()) {
    let at = groups.findIndex((g) => g.every((m) => sameMerchant(m, k)));
    if (at < 0) at = groups.push([]) - 1;
    groups[at].push(k);
    of.set(k, at);
  }
  return new Map(names.map((n) => [n, of.get(keys.get(n)!)!]));
}

/** Pairs of the same merchant and currency no more than `windowDays` apart, oldest first. */
function closePairs(charges: Charge[], windowDays: number): { a: Charge; b: Charge; group: Charge[] }[] {
  const cluster = clusterNames(charges.map((c) => c.name)), groups = new Map<string, Charge[]>();
  for (const c of [...charges].sort((a, b) => a.day - b.day || a.id.localeCompare(b.id))) {
    const key = `${cluster.get(c.name)}|${c.currency}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(c);
  }
  const out: { a: Charge; b: Charge; group: Charge[] }[] = [];
  for (const group of groups.values()) for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length && group[j].day - group[i].day <= windowDays; j++) out.push({ a: group[i], b: group[j], group });
  return out;
}

/** Equal or within 0.5% amounts under two different names (or vendor records). The same name twice is the duplicate rule's job. */
export function aliasDuplicates(charges: Charge[], windowDays = 5): AliasDuplicate[] {
  return closePairs(charges, windowDays).flatMap(({ a, b }) =>
    a.cents > 0 && (a.name !== b.name || a.vendorId !== b.vendorId) && Math.abs(a.cents - b.cents) * 200 <= Math.max(a.cents, b.cents)
      ? [{ a, b, gapDays: b.day - a.day, exact: a.cents === b.cents }] : []);
}

/** Two charges, each at most 85% of the merchant's usual one, that together come to it (within 1%). Needs 3 other charges. */
export function splitPairs(charges: Charge[], windowDays = 3): SplitPair[] {
  return closePairs(charges, windowDays).flatMap(({ a, b, group }) => {
    const others = group.filter((c) => c !== a && c !== b && c.cents > 0).map((c) => c.cents).sort((x, y) => x - y);
    if (others.length < 3 || a.cents <= 0 || b.cents <= 0) return [];
    const usualCents = others[(others.length - 1) >> 1], sumCents = a.cents + b.cents;
    const small = (c: Charge) => c.cents * 100 <= usualCents * 85;
    return small(a) && small(b) && Math.abs(sumCents - usualCents) <= Math.max(1, Math.floor(usualCents / 100)) ? [{ a, b, gapDays: b.day - a.day, sumCents, usualCents }] : [];
  });
}
