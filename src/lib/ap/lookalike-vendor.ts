import { foldConfusables, hasInvisible, mixedScriptWords } from "../../security/text-guard";
import { looksMistyped } from "../audit/rules/duplicates";
import type { Vendor } from "../types";

/**
 * A vendor name that imitates another one is how a first payment is redirected: "Аcme GmbH" with a Cyrillic А, "Acme Gmbh Ltd",
 * "Acrne" for "Acme". This compares names only after look-alike letters are folded, so a pair that reads the same to a person
 * but differs underneath is found. Pure; the person decides what the pair means.
 */
export type LookalikeKind = "homoglyph" | "hidden_characters" | "suffix_swap" | "near_name";
export interface Lookalike { kind: LookalikeKind; vendorId: string; otherId?: string; text: string }

const SUFFIX = /\b(gmbh|ag|kg|ug|bv|b v|nv|n v|ltd|limited|llc|inc|corp|co|plc|sa|sas|sarl|srl|spa|ab|as|oy|oyj|aps|pty|se)\b\.?/g;
/** The name with case, accents, punctuation and look-alike letters folded; legal suffixes kept apart from the core. */
export function nameKey(name: string): { core: string; suffix: string } {
  const folded = foldConfusables(name).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const suffixes: string[] = [];
  const core = folded.replace(SUFFIX, (m) => { suffixes.push(m.replace(/[ .]/g, "")); return " "; }).replace(/\s+/g, "").trim();
  return { core, suffix: suffixes.sort().join(",") };
}
/** Confusable-folded but otherwise untouched: used to tell "same letters" from "same-looking letters". */
/** True when folding look-alike letters changes the name. */
const imitates = (s: string) => foldConfusables(s) !== s.normalize("NFKC");
const plain = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

export function lookalikeVendors(vendors: readonly Vendor[]): Lookalike[] {
  const out: Lookalike[] = [];
  const keys = vendors.map((v) => ({ v, k: nameKey(v.name) }));
  for (const { v } of keys) {
    if (hasInvisible(v.name)) out.push({ kind: "hidden_characters", vendorId: v.id, text: `"${v.name.replace(/[^\x20-\x7e -￿]/g, "?")}" contains characters you cannot see.` });
    else if (mixedScriptWords(v.name).length) out.push({ kind: "homoglyph", vendorId: v.id, text: `"${v.name}" mixes Latin letters with Cyrillic or Greek ones that look the same.` });
  }
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const a = keys[i], b = keys[j];
    if (!a.k.core || !b.k.core) continue;
    if (a.k.core === b.k.core) {
      if (plain(a.v.name) !== plain(b.v.name) && (imitates(a.v.name) || imitates(b.v.name)))
        out.push({ kind: "homoglyph", vendorId: a.v.id, otherId: b.v.id, text: `"${a.v.name}" and "${b.v.name}" read the same but are spelled with different letters.` });
      else if (a.k.suffix !== b.k.suffix) out.push({ kind: "suffix_swap", vendorId: a.v.id, otherId: b.v.id, text: `"${a.v.name}" and "${b.v.name}" differ only in the legal form.` });
    } else if (Math.min(a.k.core.length, b.k.core.length) >= 6 && !/\d/.test(a.k.core + b.k.core) && // "Hosting 1" and "Hosting 2" are different vendors
       (looksMistyped(a.k.core, b.k.core) || oneEdit(a.k.core, b.k.core)) && a.k.suffix === b.k.suffix)
      out.push({ kind: "near_name", vendorId: a.v.id, otherId: b.v.id, text: `"${a.v.name}" is one character away from "${b.v.name}".` });
  }
  return out;
}

/** Exactly one substitution, insertion or deletion. */
function oneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) && i < a.length;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  return s.slice(i) === l.slice(i + 1);
}
