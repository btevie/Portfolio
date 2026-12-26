import type { AuditFinding } from "./types";

/**
 * Findings are written for the person using the app ("you recorded…"). In a letter the vendor is "you", so the sentence is
 * turned to the sender's voice, or replaced by the bare figures when it cannot be turned safely.
 */
const TURN: [RegExp, string][] = [
  [/\bYou told Overbill the contract caps\b/g, "The contract caps"],
  [/\bYou (recorded|set)\b/g, "I $1"],
  [/\byou (recorded|typed|set)\b/g, "I $1"],
  [/\bYour\b/g, "My"],
  [/\byour\b/g, "my"],
];
/** A sentence telling the reader what to do ("Check the contract.", "Verify before disputing.") is a note to the sender, never part of what the vendor reads. */
const ADVICE = /^(?:check|verify|confirm|compare|make sure|review|record|look (?:at|for)|read (?:the|it)|before (?:disputing|paying|sending))\b/i;
export const withoutAdvice = (s: string): string => s.split(/(?<=[.!?])\s+(?=\p{Lu})/u).filter((x) => !ADVICE.test(x.trim())).join(" ");
const turn = (s: string) => TURN.reduce((t, [re, to]) => t.replace(re, to), s);
const forTheUser = (s: string) => /\b(you|overbill)\b/i.test(s);

export function vendorExplanation(f: AuditFinding): string {
  const t = turn(withoutAdvice(f.explanation));
  if (t && !forTheUser(t)) return t;
  return f.expected && f.actual ? `The bill shows ${turn(f.actual)}, where I expected ${turn(f.expected)}.` : "This charge does not match my records.";
}
export const vendorTitle = (f: AuditFinding): string => turn(f.title);
