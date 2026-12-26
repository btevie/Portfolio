/**
 * Four numbers, kept apart on purpose: one blended score hides a reader that is good at totals and bad at signs.
 * Lines are matched by signed amount in whole cents; descriptions are not labelled in the corpus, so they are not scored.
 */
import type { Run } from "./pipeline";
import { failures, matched } from "./scorecard";
import type { Fixture } from "./schema";

export interface Share { right: number; of: number; pct: number }
export interface Accuracy {
  lines: { precision: Share; recall: Share; f1: number };
  /** Total read to the cent and the bill adds up. */
  reconciliation: Share;
  /** Money back (a negative line or total) read as money back, to the cent. */
  signs: Share;
  /** Ambiguous photo reads that were refused, held, or still read exactly. `silent` lists the ones that passed with wrong figures. */
  abstention: Share & { refusedOrHeld: number; exact: number; silent: string[] };
}

const share = (right: number, of: number): Share => ({ right, of, pct: of ? Math.round((1000 * right) / of) / 10 : 100 });
const linesRight = (f: Fixture, r: Run) => !!f.expectedSignedLineCents && r.lines.length === f.expectedSignedLineCents.length && matched(f.expectedSignedLineCents, r.lines) === r.lines.length;

export function accuracy(corpus: readonly Fixture[], runs: readonly Run[], ambiguous: readonly Fixture[], ambiguousRuns: readonly Run[]): Accuracy {
  const by = new Map(runs.map((r) => [r.id, r]));
  let hit = 0, want = 0, got = 0, reconciled = 0, signsRight = 0, signs = 0;
  for (const f of corpus) {
    const r = by.get(f.id)!;
    if (f.expectedSignedLineCents) {
      want += f.expectedSignedLineCents.length; got += r.lines.length; hit += matched(f.expectedSignedLineCents, r.lines);
      const back = f.expectedSignedLineCents.filter((v) => v < 0);
      signs += back.length; signsRight += matched(back, r.lines);
    }
    if (f.expectedTotalDueCents < 0) { signs++; if (r.total === f.expectedTotalDueCents) signsRight++; }
    if (!r.error && r.total === f.expectedTotalDueCents && r.reconciles === "ok") reconciled++;
  }
  const precision = share(hit, got), recall = share(hit, want);
  const f1 = hit ? Math.round((2000 * hit) / (got + want)) / 10 : 0;

  // The golden cases already marked as not readable yet belong with the ambiguous set.
  const doubtful = [...corpus.filter((f) => f.status === "needs-review" && f.input.kind === "ocr").map((f) => [f, by.get(f.id)!] as const), ...ambiguous.map((f) => [f, ambiguousRuns.find((r) => r.id === f.id)!] as const)];
  let refusedOrHeld = 0, exact = 0;
  const silent: string[] = [];
  for (const [f, r] of doubtful) {
    if (r.error || r.reconciles !== "ok") refusedOrHeld++;
    else if (linesRight(f, r) && r.total === f.expectedTotalDueCents && !failures(f, r).includes("tax")) exact++;
    else silent.push(f.id);
  }
  return { lines: { precision, recall, f1 }, reconciliation: share(reconciled, corpus.length), signs: share(signsRight, signs), abstention: { ...share(refusedOrHeld + exact, doubtful.length), refusedOrHeld, exact, silent } };
}

const show = (s: Share) => `${s.pct}% (${s.right}/${s.of})`;
export const accuracyText = (a: Accuracy): string => [
  `line-item F1               ${a.lines.f1}%  (precision ${show(a.lines.precision)}, recall ${show(a.lines.recall)})`,
  `exact-cent reconciliation  ${show(a.reconciliation)}`,
  `credit and sign accuracy   ${show(a.signs)}`,
  `safe abstention            ${show(a.abstention)}: ${a.abstention.refusedOrHeld} refused or held, ${a.abstention.exact} read exactly, silently wrong: ${a.abstention.silent.join(", ") || "none"}`,
].join("\n");

/** How the figures are laid out on the page, judged from the text alone. */
export function layoutOf(text: string): "bar table" | "pipe rows" | "numbered list" | "aligned columns" | "free text" {
  const rows = text.split("\n").map((r) => r.trim()).filter(Boolean);
  const count = (rx: RegExp) => rows.filter((r) => rx.test(r)).length;
  if (count(/^\|.*\|$/) >= 2) return "bar table";
  if (count(/\S\s*\|[^|]*\|[^|]*\S/) >= 2) return "pipe rows";
  if (count(/^\d{1,2}[.)]\s/) >= 2) return "numbered list";
  if (count(/\S(?:\t| {2,})[-€$£]?\d[\d.,' ]*[.,]\d{2}$/) >= 2) return "aligned columns";
  return "free text";
}

export interface Slice { by: "source" | "layout" | "locale"; name: string; cases: number; recall: Share; reconciliation: Share }
export interface Bucket { level: "high" | "medium" | "low"; lines: number; right: Share }

export function slices(corpus: readonly Fixture[], runs: readonly Run[]): Slice[] {
  const by = new Map(runs.map((r) => [r.id, r]));
  const keys: [Slice["by"], (f: Fixture) => string][] = [["source", (f) => f.input.kind], ["layout", (f) => layoutOf(f.input.text)], ["locale", (f) => f.locale]];
  return keys.flatMap(([dimension, key]) => [...new Set(corpus.map(key))].sort().map((name) => {
    const group = corpus.filter((f) => key(f) === name);
    let hit = 0, want = 0, ok = 0;
    for (const f of group) {
      const r = by.get(f.id)!;
      if (f.expectedSignedLineCents) { want += f.expectedSignedLineCents.length; hit += matched(f.expectedSignedLineCents, r.lines); }
      if (!r.error && r.total === f.expectedTotalDueCents && r.reconciles === "ok") ok++;
    }
    return { by: dimension, name, cases: group.length, recall: share(hit, want), reconciliation: share(ok, group.length) };
  }));
}

/** Of the lines the reader called high, medium or low confidence, how many were actually right. Well calibrated: high is near 100%. */
export function calibration(corpus: readonly Fixture[], runs: readonly Run[]): Bucket[] {
  const by = new Map(runs.map((r) => [r.id, r]));
  const tally = { high: [0, 0], medium: [0, 0], low: [0, 0] };
  for (const f of corpus) {
    if (!f.expectedSignedLineCents) continue;
    const left = [...f.expectedSignedLineCents];
    for (const line of by.get(f.id)!.confidence) {
      const at = left.indexOf(line.cents);
      if (at >= 0) { left.splice(at, 1); tally[line.level][0]++; }
      tally[line.level][1]++;
    }
  }
  return (["high", "medium", "low"] as const).map((level) => ({ level, lines: tally[level][1], right: share(tally[level][0], tally[level][1]) }));
}

export const sliceText = (list: readonly Slice[]): string => list.map((s) => `  ${s.by.padEnd(7)} ${s.name.padEnd(16)} ${String(s.cases).padStart(2)} cases  recall ${s.recall.of ? show(s.recall) : "no line truth"}  reconciled ${show(s.reconciliation)}`).join("\n");
export const calibrationText = (list: readonly Bucket[]): string => list.map((b) => `  ${b.level.padEnd(7)} ${b.lines ? `${show(b.right)} right` : "no lines"}`).join("\n");

/**
 * What the mistakes would cost a person, in points. A wrong figure that passes unnoticed costs its full weight; one that was
 * refused or held for review costs a tenth; a right figure held anyway costs the person a moment. Invoice numbers are scored
 * where the case labels one.
 */
export const COST = { total: 100, sign: 100, currency: 80, tax: 40, vendor: 20, date: 20, number: 40, line: 10 } as const;
export const CAUGHT_DIVISOR = 10;
export const NEEDLESS_HOLD = 2;
export interface CostScore { points: number; perCase: number; silent: number; caught: number; needlessHolds: number; byField: Record<string, number> }

export function costScore(corpus: readonly Fixture[], runs: readonly Run[]): CostScore {
  const by = new Map(runs.map((r) => [r.id, r]));
  const byField: Record<string, number> = {};
  let silent = 0, caught = 0, needlessHolds = 0;
  for (const f of corpus) {
    const r = by.get(f.id)!, doubts = new Set(r.doubts ?? []), refused = !!r.error || r.reconciles !== "ok";
    let wrongHere = 0;
    const miss = (kind: keyof typeof COST, field: string, times = 1) => {
      if (!times) return;
      const held = refused || doubts.has(field);
      wrongHere += times;
      if (held) caught += times; else silent += times;
      byField[kind] = (byField[kind] ?? 0) + times * (held ? COST[kind] / CAUGHT_DIVISOR : COST[kind]);
    };
    if (r.total !== f.expectedTotalDueCents) miss(r.total && r.total === -f.expectedTotalDueCents ? "sign" : "total", "total");
    if (f.expectedCurrency && r.currency !== f.expectedCurrency) miss("currency", "currency");
    if (f.expectedTaxCents !== null && r.tax !== f.expectedTaxCents) miss("tax", "total");
    if (f.expectedVendor && r.vendor.toLowerCase() !== f.expectedVendor.toLowerCase()) miss("vendor", "vendorName");
    if (f.expectedNumber && (r.number ?? "").toLowerCase() !== f.expectedNumber.toLowerCase()) miss("number", "number");
    if (f.expectedDate && r.date !== f.expectedDate) miss("date", "date");
    if (f.expectedSignedLineCents) {
      const hit = matched(f.expectedSignedLineCents, r.lines);
      const flipped = f.expectedSignedLineCents.filter((v) => !r.lines.includes(v) && r.lines.includes(-v)).length;
      miss("sign", "total", flipped);
      miss("line", "total", Math.max(0, Math.max(f.expectedSignedLineCents.length, r.lines.length) - hit - flipped));
    }
    // An ordinary text read with nothing wrong should not ask for anything about the money.
    if (!wrongHere && !r.error && f.input.kind === "text" && (doubts.has("total") || doubts.has("currency"))) { needlessHolds++; byField.needlessHold = (byField.needlessHold ?? 0) + NEEDLESS_HOLD; }
  }
  const points = Object.values(byField).reduce((a, v) => a + v, 0);
  return { points, perCase: corpus.length ? Math.round((100 * points) / corpus.length) / 100 : 0, silent, caught, needlessHolds, byField };
}

export const costText = (c: CostScore): string => [
  `cost-weighted error        ${c.points} points, ${c.perCase} per case (lower is better)`,
  `  wrong and unnoticed ${c.silent}, wrong but held or refused ${c.caught}, right but held ${c.needlessHolds}`,
  `  by field: ${Object.entries(c.byField).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`,
].join("\n");
