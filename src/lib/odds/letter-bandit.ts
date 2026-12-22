/** Thompson sampling over the three letter tones, learning only from how the person's own cases turned out. */
import { disputeOutcome } from "../dispute-outcome";
import { TONES, type Tone } from "../dispute-tone";
import type { ISODate, RecoveryRecord } from "../types";
import { seeded } from "./rng";

export const MIN_RESULTS = 3;
export interface Arm { tone: Tone; won: number; tried: number }
export interface Suggestion { tone: Tone; arm: Arm; finished: number; /** True when the history only covers this kind of vendor. */ sameKind: boolean }

function arms(records: RecoveryRecord[], asOf: ISODate): Arm[] {
  return TONES.map(({ id }) => {
    const results = records.filter((r) => r.letterTone === id).map((r) => disputeOutcome(r, asOf)).filter((o) => o === "settled" || o === "partial" || o === "rejected");
    return { tone: id, tried: results.length, won: results.filter((o) => o !== "rejected").length };
  });
}

/** Beta(a, b) for whole a and b: the a-th smallest of a+b-1 uniform draws. */
function beta(a: number, b: number, rand: () => number): number {
  return Array.from({ length: a + b - 1 }, rand).sort((x, y) => x - y)[a - 1];
}

export function suggestTone(records: RecoveryRecord[], current: RecoveryRecord, kindOf: (vendorId: string) => string, asOf: ISODate): Suggestion | null {
  const others = records.filter((r) => r.id !== current.id);
  const count = (a: Arm[]) => a.reduce((n, x) => n + x.tried, 0);
  let list = arms(others.filter((r) => kindOf(r.vendorId) === kindOf(current.vendorId)), asOf);
  const sameKind = count(list) >= MIN_RESULTS;
  if (!sameKind) list = arms(others, asOf);
  if (count(list) < MIN_RESULTS) return null;
  const rand = seeded(`${current.id}:${list.map((a) => `${a.won}/${a.tried}`).join(",")}`);
  const drawn = list.map((arm) => ({ arm, v: beta(1 + arm.won, 1 + arm.tried - arm.won, rand) })).sort((a, b) => b.v - a.v)[0].arm;
  return { tone: drawn.tone, arm: drawn, finished: count(list), sameKind };
}
