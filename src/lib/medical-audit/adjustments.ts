import { fmt } from "./money";
import type { Eob, MedicalFinding, PostedAdjustment, ProviderBill } from "./types";

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const norm = (c?: string) => (c ?? "").toUpperCase();
export interface WriteOff { code: string; serviceDate: string; expectedMinor: number; parts: number[]; /** "adjustments": printed split lines; "allowed": billed − allowed on the line(s). */ basis: "adjustments" | "allowed" }

/**
 * What the EOB says is written off, per procedure code and date, adding the split adjustment lines. When an EOB prints adjustment lines for a code,
 * they are the figure (their sum); otherwise it is billed − allowed on that code's lines. A code with neither writes off nothing.
 */
export function eobWriteOffs(eob: Eob): WriteOff[] {
  const keys = new Map<string, WriteOff>();
  const at = (code: string, date: string) => { const k = `${code}|${date}`; return keys.get(k) ?? (keys.set(k, { code, serviceDate: date, expectedMinor: 0, parts: [], basis: "allowed" }), keys.get(k)!); };
  for (const a of eob.adjustments ?? []) if (a.code && a.amountMinor > 0) { const w = at(norm(a.code), a.serviceDate ?? ""); w.parts.push(a.amountMinor); w.basis = "adjustments"; }
  for (const e of eob.lines) if (e.code && e.allowedMinor !== undefined) {
    const w = at(norm(e.code), e.serviceDate ?? ""), gap = Math.max(0, e.billedMinor - e.allowedMinor);
    if (w.basis === "allowed" && gap > 0) w.parts.push(gap);
  }
  // An adjustment printed without a date covers the whole code: it replaces the billed − allowed gap of that code's dated lines instead of adding to it.
  for (const [k, w] of [...keys]) if (w.basis === "adjustments" && !w.serviceDate) for (const [k2, w2] of [...keys]) if (w2.code === w.code && w2.serviceDate && w2.basis === "allowed") keys.delete(k2);
  for (const w of keys.values()) w.expectedMinor = sum(w.parts);
  return [...keys.values()].filter((w) => w.expectedMinor > 0);
}

const posted = (list: PostedAdjustment[], w: WriteOff) => list.filter((p) => norm(p.code) === w.code && (!p.serviceDate || !w.serviceDate || p.serviceDate === w.serviceDate));

/**
 * Write-offs the EOB grants against write-offs the provider posts. Per code, split lines on each side are added first, then compared, so a bill that
 * posts only the first of two adjustments is caught at once. A statement with only a single total of credited adjustments is checked as a whole.
 */
export function adjustmentChecks(bill: ProviderBill, eob: Eob): MedicalFinding[] {
  const f = (n: number) => fmt(n, bill.currency), out: MedicalFinding[] = [], expected = eobWriteOffs(eob);
  if (!expected.length) return out;
  const postings = bill.adjustmentLines;
  if (postings) {
    for (const w of expected) {
      const mine = posted(postings, w), got = sum(mine.map((p) => p.amountMinor)), short = w.expectedMinor - got;
      if (short <= 0) continue;
      const lineIds = bill.lines.filter((l) => norm(l.code) === w.code && (!l.serviceDate || !w.serviceDate || l.serviceDate === w.serviceDate)).map((l) => l.id);
      out.push({
        id: `writeoff-${w.code}-${w.serviceDate}`, kind: "partial_writeoff", amountMinor: short, lineIds: [],
        title: `${w.code}: only ${f(got)} of the ${f(w.expectedMinor)} write-off is posted`,
        proof: [`EOB adjustments for ${w.code}${w.serviceDate ? ` on ${w.serviceDate}` : ""}: ${w.parts.map(f).join(" + ")} = ${f(w.expectedMinor)}${w.basis === "allowed" ? " (billed − allowed)" : ""}`,
          `Statement posts ${mine.length ? mine.map((p) => f(p.amountMinor)).join(" + ") : "nothing"} = ${f(got)}`, `${f(w.expectedMinor)} − ${f(got)} = ${f(short)} not written off`, ...(lineIds.length ? [`Applies to line${lineIds.length === 1 ? "" : "s"} ${lineIds.join(", ")}`] : [])],
      });
    }
  } else if (bill.adjustmentsCreditedMinor !== undefined) {
    const total = sum(expected.map((w) => w.expectedMinor)), short = total - bill.adjustmentsCreditedMinor;
    if (short > 0) out.push({
      id: "writeoff-total", kind: "partial_writeoff", amountMinor: short, lineIds: [], title: `Statement credits ${f(bill.adjustmentsCreditedMinor)} of ${f(total)} in write-offs`,
      proof: [`EOB write-offs by code: ${expected.map((w) => `${w.code} ${f(w.expectedMinor)}`).join(" + ")} = ${f(total)}`, `Statement credits adjustments ${f(bill.adjustmentsCreditedMinor)}`, `${f(total)} − ${f(bill.adjustmentsCreditedMinor)} = ${f(short)} not written off`],
    });
  }
  return out;
}
