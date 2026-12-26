/**
 * CPT modifier and EOB consistency flags. They question the coding, not the money: every amount is zero, so nothing here is added
 * to what can be disputed.
 */
import { bestLink } from "../linkage/fellegi-sunter";
import { fmt } from "./money";
import type { Eob, MedicalFinding, ProviderBill, ProviderLine } from "./types";

const isEm = (code: string) => /^99[2-4]\d\d$/.test(code);
const flag = (id: string, kind: "modifier_conflict" | "eob_mismatch", title: string, proof: string[], lineIds: string[] = []): MedicalFinding => ({ id, kind, title, amountMinor: 0, lineIds, proof });

function modifierProblems(l: ProviderLine): [string, string][] {
  const mods = (l.modifiers ?? []).map((m) => m.toUpperCase()), has = (m: string) => mods.includes(m), out: [string, string][] = [];
  const bad = mods.filter((m) => !/^[A-Z0-9]{2}$/.test(m));
  if (bad.length) out.push(["format", `Modifier ${bad.join(", ")} is not two letters or digits`]);
  if (has("25") && l.code && !isEm(l.code)) out.push(["25", `Modifier 25 belongs on an evaluation and management visit, and ${l.code} is not one`]);
  if (has("50") && (has("LT") || has("RT"))) out.push(["50-side", "Modifier 50 (both sides) is combined with a single-side modifier"]);
  if (has("50") && l.units > 1) out.push(["50-units", `Modifier 50 already means both sides, yet ${l.units} units are billed`]);
  if (has("LT") && has("RT")) out.push(["lt-rt", "Left (LT) and right (RT) are both on one line"]);
  if (has("26") && has("TC")) out.push(["26-tc", "Professional (26) and technical (TC) parts are both on one line"]);
  return out;
}

export function codingChecks(bill: ProviderBill, eob?: Eob): MedicalFinding[] {
  const out: MedicalFinding[] = [];
  for (const l of bill.lines) for (const [key, text] of modifierProblems(l)) out.push(flag(`modifier-${key}-${l.id}`, "modifier_conflict", `${l.code ?? l.description}: check the modifier`, [text], [l.id]));

  const coded = (eob?.lines ?? []).filter((e) => e.code);
  if (!coded.length) return out; // an EOB without codes cannot be compared code by code
  const up = (c?: string) => (c ?? "").toUpperCase();
  const billCodes = new Set(bill.lines.map((l) => up(l.code)).filter(Boolean)), eobCodes = new Set(coded.map((e) => up(e.code)));
  for (const code of billCodes) if (!eobCodes.has(code)) {
    const mine = bill.lines.filter((l) => up(l.code) === code);
    // The insurer may have filed it under another code: compare charge, date and wording with the EOB lines no bill code claims.
    const near = bestLink({ amountMinor: BigInt(mine[0].amountMinor), date: mine[0].serviceDate, text: mine[0].description }, coded.filter((e) => !billCodes.has(up(e.code))),
      (e) => ({ amountMinor: e.billedMinor > 0 ? BigInt(e.billedMinor) : undefined, date: e.serviceDate, text: e.label }));
    out.push(flag(`eob-missing-${code}`, "eob_mismatch", `${code} is on the bill but not on the EOB`, ["The insurer's statement has no line with this code. Ask whether it was submitted.", ...(near ? [`EOB line ${near.item.code} "${near.item.label}" may be the same service (${near.reasons.join(", ")}). Check which code is right.`] : [])], mine.map((l) => l.id)));
  }
  for (const code of eobCodes) {
    if (!billCodes.has(code)) { out.push(flag(`eob-extra-${code}`, "eob_mismatch", `${code} is on the EOB but not on the bill`, ["The insurer processed a code this statement does not show. Ask for the itemised bill."])); continue; }
    const mine = bill.lines.filter((l) => up(l.code) === code), theirs = coded.filter((e) => up(e.code) === code);
    const billed = mine.reduce((a, l) => a + l.amountMinor, 0), sent = theirs.reduce((a, e) => a + e.billedMinor, 0);
    if (sent > 0 && billed !== sent) out.push(flag(`eob-billed-${code}`, "eob_mismatch", `${code}: the bill and the EOB show different charges`, [`Bill: ${fmt(billed, bill.currency)}`, `EOB billed amount: ${fmt(sent, bill.currency)}`], mine.map((l) => l.id)));
    const dates = new Set(mine.map((l) => l.serviceDate).filter(Boolean));
    const other = theirs.find((e) => e.serviceDate && dates.size && !dates.has(e.serviceDate));
    if (other) out.push(flag(`eob-date-${code}`, "eob_mismatch", `${code}: the service date differs on the EOB`, [`Bill: ${[...dates].join(", ")}`, `EOB: ${other.serviceDate}`], mine.map((l) => l.id)));
  }
  return out;
}
