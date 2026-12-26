/**
 * Logistics and charter billing: demurrage / detention recalculated from free time, tiers and the movement dates; charter and ACMI
 * block-hour rates and pass-through costs against the contract. Days are counted on calendar dates, money in integer minor units.
 */
import { D } from "../audit/money";
import { DAY, daysBetween, parseISO } from "../audit/normalize";
import { fromMinor, mulMinor, toMinor } from "../engine/minor";
import type { AuditContext } from "../audit/types";
import type { AuditFinding, Invoice, InvoiceLineItem } from "../types";
import { lineMinor, nicheFinding, positive, show, type NicheFinding } from "./shared";
import type { DemurrageTier, NicheTerms } from "./types";

const DEM = /\b(demurrage|detention|per[- ]?diem|storage|dwell)\b/i;
const CONTAINER = /\b[A-Z]{4}\d{7}\b/;
const ISO = "(\\d{4}-\\d{2}-\\d{2})";
const START = new RegExp(`(?:discharg\\w*|unload\\w*|available|gate[- ]?out|pick[- ]?up|full[- ]?out|arriv\\w*|ata)\\D{0,14}${ISO}`, "i");
const END = new RegExp(`(?:empty[- ]?(?:return\\w*|in)|return\\w*|gate[- ]?in|full[- ]?in|dropp?ed(?:[- ]off)?)\\D{0,14}${ISO}`, "i");
const RANGE = new RegExp(`(?:from\\s+)?${ISO}\\s*(?:to|until|-|–|→)\\s*${ISO}`, "i");
const FREE = /(\d{1,3})\s*(?:calendar\s*)?(?:free\s*days?|days?\s*free)|free\s*(?:time|days?)\D{0,8}(\d{1,3})/i;

export interface Movement { start: number; end: number; startISO: string; endISO: string }
/** Start and end dates of the movement a line charges for, read from its own text or from another line about the same container. */
export function movementOf(l: InvoiceLineItem, lines: InvoiceLineItem[]): Movement | null {
  const read = (t: string) => {
    const r = RANGE.exec(t), s = START.exec(t), e = END.exec(t);
    const a = s?.[1] ?? r?.[1], b = e?.[1] ?? r?.[2];
    const x = a ? parseISO(a) : null, y = b ? parseISO(b) : null;
    return x !== null && y !== null && y >= x ? { start: x, end: y, startISO: a!, endISO: b! } : null;
  };
  const own = read(l.description);
  if (own) return own;
  const id = CONTAINER.exec(l.description)?.[0];
  if (!id) return null;
  for (const o of lines) if (o !== l && o.description.includes(id)) { const m = read(o.description); if (m) return m; }
  return null;
}

/** Days that count between two dates: the start day only when `countStart`, never a skipped date or weekend. */
export function countedDays(m: Movement, o: { countStart: boolean; skip: Set<string>; weekends: boolean }): number {
  let n = 0;
  for (let t = m.start + (o.countStart ? 0 : DAY), i = 0; t <= m.end && i < 2000; t += DAY, i++) {
    const d = new Date(t), dow = d.getUTCDay();
    if (o.weekends && (dow === 0 || dow === 6)) continue;
    if (o.skip.has(d.toISOString().slice(0, 10))) continue;
    n++;
  }
  return n;
}

/** Cost of `days` chargeable days (day 1 = first day after free time) under tiered daily rates, in minor units. */
export function tierCost(days: number, tiers: DemurrageTier[], cur: string): bigint {
  let sum = BigInt(0);
  for (const t of tiers) {
    const from = Math.max(1, t.fromDay), to = Math.min(days, t.toDay ?? days);
    if (to >= from) sum += mulMinor(String(to - from + 1), t.rate, cur);
  }
  return sum;
}

const BLOCK = /\b(block[- ]?hours?|acmi|wet[- ]?lease|flight hours?|charter hours?)\b/i;
const PASS = /\b(fuel|nav(igation)?( (fees?|charges?))?|landing|handling|overflight|catering|de-?ic\w*|crew (hotel|accommodation|transport|per[- ]?diem)|insurance|war[- ]risk|parking|airport (fees?|charges?)|slot)\b/i;
const MARKUP = /\b(mark-?up|admin(istration)?|handling|management|service) (fee|charge)\b|\b\d+(\.\d+)?\s*%\s*(admin|mark-?up|handling)/i;
const CHARTER = /\b(acmi|wet[- ]?lease|charter|block[- ]?hours?|flight hours?)\b/i;

export function logisticsFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  const out: AuditFinding[] = [];
  const cur = inv.currency, terms: NonNullable<NicheTerms["logistics"]> = ctx.vendor?.contract?.niche?.logistics ?? {};
  const mk = (f: Omit<NicheFinding, "pack" | "ruleId"> & { ruleId?: NicheFinding["ruleId"] }) => out.push(nicheFinding(inv, { pack: "logistics", ruleId: "contract_rate", ...f }));
  const lines = inv.lineItems;

  // 1. Demurrage and detention.
  for (const l of lines) {
    if (l.kind === "fee" && !DEM.test(l.description)) continue;
    if (!DEM.test(l.description) || D(l.total).lte(0)) continue;
    const mv = movementOf(l, lines);
    if (!mv) continue;
    const free = terms.freeDays ?? (() => { const f = FREE.exec(lines.map((x) => x.description).join("\n")); return f ? Number(f[1] ?? f[2]) : undefined; })();
    const opts = { countStart: terms.countStartDay === true, skip: new Set(terms.skipDates ?? []), weekends: terms.skipWeekends === true };
    const counted = countedDays(mv, opts), span = daysBetween(mv.start, mv.end) + 1;
    const billed = lineMinor(l, cur), qty = D(l.quantity);
    const tag = CONTAINER.exec(l.description)?.[0];
    const ev = [`Line "${l.description}": ${l.total}`, `Movement ${mv.startISO} to ${mv.endISO}: ${counted} day(s) counted${terms.countStartDay ? "" : " (start day not counted)"}`];
    if (free !== undefined || terms.tiers?.length) {
      const chargeable = Math.max(0, counted - (free ?? 0));
      const expected = terms.tiers?.length ? tierCost(chargeable, terms.tiers, cur) : D(l.unitPrice).gt(0) ? mulMinor(String(chargeable), l.unitPrice, cur) : null;
      if (expected !== null && billed > expected) {
        mk({ code: "demurrage", lineId: l.id, likely: true, title: `${tag ? `${tag}: ` : ""}demurrage or detention is more than the free time and tiers allow`, explanation: `${counted} day(s) minus ${free ?? 0} free leaves ${chargeable} chargeable, which comes to ${show(expected, cur)} on your terms. The bill charges ${show(billed, cur)}${qty.gt(chargeable) ? ` for ${qty.toString()} days` : ""}.`, expected: show(expected, cur), actual: show(billed, cur), risk: billed - expected, evidence: [...ev, `Free days: ${free ?? 0}`, terms.tiers?.length ? `Tiers: ${terms.tiers.map((t) => `day ${t.fromDay}${t.toDay ? `–${t.toDay}` : "+"} @ ${t.rate}`).join(", ")}` : `Daily rate: ${l.unitPrice}`], confidence: terms.freeDays !== undefined ? "high" : "medium", confidenceReason: terms.freeDays !== undefined ? "Recalculated from the free time, tiers and dates you entered." : "Free time was read from wording on the bill.", uncertainty: "The carrier's day-count convention (start day, weekends, holidays) can differ; set it in the vendor's terms.", action: "Ask for the movement log and the day-by-day calculation, and a credit for the days beyond free time." });
      }
    } else if (D(l.unitPrice).gt(0) && qty.gt(span)) {
      const over = mulMinor(qty.minus(span).toString(), l.unitPrice, cur);
      mk({ code: "demurrage-days", lineId: l.id, title: `${tag ? `${tag}: ` : ""}more days billed than the equipment was out`, explanation: `${qty.toString()} day(s) are billed but the movement runs ${mv.startISO} to ${mv.endISO}, at most ${span} day(s).`, expected: `${span} day(s)`, actual: `${qty.toString()} day(s)`, risk: positive(over), evidence: ev, confidence: "medium", confidenceReason: "The dates and the day count are on the bill; free time is unknown.", uncertainty: "Free time and the counting convention are not known, so this is the most the days could be.", action: "Ask for the movement log behind the day count.", likely: false });
    }
  }

  // 2. Charter / ACMI.
  const ch = terms.charter;
  if (ch || lines.some((l) => CHARTER.test(l.description))) {
    const items = lines.filter((l) => D(l.total).gt(0));
    const allowed = (ch?.passThrough ?? []).map((w) => w.toLowerCase());
    const covered = (ch?.included ?? []).map((w) => w.toLowerCase());
    const isPass = (l: InvoiceLineItem) => PASS.test(l.description) && !BLOCK.test(l.description);
    let passBase = BigInt(0);
    for (const l of items) {
      const d = l.description.toLowerCase(), billed = lineMinor(l, cur);
      if (BLOCK.test(l.description) && ch?.blockHourRate && D(l.unitPrice).gt(0)) {
        const rate = toMinor(ch.blockHourRate, cur), unit = toMinor(l.unitPrice, cur);
        if (unit > rate) {
          const over = mulMinor(l.quantity, fromMinor(unit - rate, cur), cur);
          mk({ code: "block-rate", lineId: l.id, likely: true, title: `Block-hour rate above the contract: "${l.description}"`, explanation: `${l.quantity} hours at ${l.unitPrice} when the contract rate is ${ch.blockHourRate}.`, expected: `${ch.blockHourRate} per hour`, actual: `${l.unitPrice} per hour`, risk: positive(over), evidence: [`Line: ${l.quantity} × ${l.unitPrice}`, `Contract block-hour rate: ${ch.blockHourRate}`], confidence: "high", confidenceReason: "Recalculated from the rate you entered.", uncertainty: "An amendment or a different aircraft type may carry another rate.", action: "Ask for the rate schedule and a credit for the difference." });
        }
        continue;
      }
      if (!isPass(l)) continue;
      const incl = covered.find((w) => d.includes(w));
      if (incl) { mk({ code: "included-cost", lineId: l.id, title: `"${l.description}" is already in the block-hour rate`, explanation: `Your terms say "${incl}" is included in the rate, yet it is billed on top.`, expected: "No separate charge", actual: show(billed, cur), risk: billed, evidence: [`Line "${l.description}": ${l.total}`, `Included in the rate: ${covered.join(", ")}`], confidence: "high", confidenceReason: "Matches a cost you listed as included.", uncertainty: "A cost above a cap may be billable separately.", action: "Ask for the clause that allows it, or a credit.", likely: true }); continue; }
      if (allowed.length && !allowed.some((w) => d.includes(w))) { mk({ code: "unlisted-passthrough", lineId: l.id, title: `"${l.description}" is not a pass-through in your terms`, explanation: `Only ${allowed.join(", ")} may be billed on at cost; this line is another kind of cost.`, expected: "A listed pass-through", actual: show(billed, cur), risk: billed, evidence: [`Line "${l.description}": ${l.total}`, `Pass-through costs: ${allowed.join(", ")}`], confidence: "medium", confidenceReason: "Wording match against your list.", uncertainty: "Your list may be incomplete.", action: "Ask which clause makes this cost billable." }); continue; }
      passBase += billed;
    }
    if (ch?.markupCapPct) for (const l of items) {
      if (!MARKUP.test(l.description) || isPass(l)) continue;
      const cap = positive(toMinor(D(fromMinor(passBase, cur)).times(ch.markupCapPct).div(100).toFixed(8), cur)), billed = lineMinor(l, cur);
      if (billed > cap) mk({ code: "markup", lineId: l.id, likely: true, title: `Mark-up on pass-through costs above the ${ch.markupCapPct}% cap`, explanation: `${ch.markupCapPct}% of ${show(passBase, cur)} pass-through costs is ${show(cap, cur)}; "${l.description}" charges ${show(billed, cur)}.`, expected: show(cap, cur), actual: show(billed, cur), risk: billed - cap, evidence: [`Line "${l.description}": ${l.total}`, `Pass-through costs on this bill: ${show(passBase, cur)}`, `Cap: ${ch.markupCapPct}%`], confidence: "high", confidenceReason: "Recalculated from the cap you entered.", uncertainty: "Pass-through lines the check could not recognise would raise the allowed amount.", action: "Ask for the pass-through invoices and the mark-up calculation." });
    }
  }
  return out;
}
