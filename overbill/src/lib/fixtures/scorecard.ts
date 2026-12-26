import type { Run } from "./pipeline";
import type { Fixture } from "./schema";

export type Bucket = "read-failed" | "sign-flip" | "carry-forward" | "ocr-confusion" | "row-drift" | "vendor" | "date" | "currency" | "tax" | "total" | "checksum" | "eob" | "false-positive";

const same = (a: number[], b: number[]) => a.length === b.length && [...a].sort((x, y) => x - y).every((v, i) => v === [...b].sort((x, y) => x - y)[i]);
/** How many expected amounts were read, each used once, sign included. */
export function matched(want: number[], got: number[]): number {
  const left = [...got];
  return want.filter((v) => { const i = left.indexOf(v); if (i < 0) return false; left.splice(i, 1); return true; }).length;
}

/** Why a case is not exact; empty when it is. */
export function failures(f: Fixture, r: Run): Bucket[] {
  if (r.error) return ["read-failed"];
  const out = new Set<Bucket>(), lines = f.expectedSignedLineCents;
  const linesOff = !!lines && !same(lines, r.lines), taxOff = f.expectedTaxCents !== null && r.tax !== f.expectedTaxCents, totalOff = r.total !== f.expectedTotalDueCents;
  if (linesOff || taxOff || totalOff) {
    const abs = (x: number[]) => x.map(Math.abs);
    if ((linesOff && same(abs(lines!), abs(r.lines))) || (totalOff && r.total === -f.expectedTotalDueCents)) out.add("sign-flip");
    else if (f.tags.includes("carry-forward") && r.lines.length !== lines?.length) out.add("carry-forward");
    else if (linesOff && f.input.kind === "ocr") out.add(r.lines.length === lines!.length ? "ocr-confusion" : "row-drift");
    else if (linesOff) out.add("row-drift");
    if (taxOff) out.add("tax");
    if (totalOff) out.add("total");
  }
  if (f.expectedVendor !== null && r.vendor !== f.expectedVendor) out.add("vendor");
  if (f.expectedDate !== null && r.date !== f.expectedDate) out.add("date");
  if (f.expectedCurrency !== null && r.currency !== f.expectedCurrency) out.add("currency");
  // A bill whose lines and stated tax are right must also pass the checksum.
  if (r.reconciles !== "ok") out.add("checksum");
  if (f.eob && r.eobExcess !== f.eob.expectedExcessCents) out.add("eob");
  if (f.clean && r.findings.length) out.add("false-positive");
  return [...out];
}

export interface Scorecard {
  cases: number;
  exactTotalPct: number;
  reconciledPct: number;
  lineAccuracyPct: number;
  /** Share of the stated vendor, billing date and currency fields read exactly. */
  headerAccuracyPct: number;
  cleanControls: number;
  falsePositivePct: number;
  quantFlagsOnControls: string[];
  quantErrors: number;
  buckets: Record<string, number>;
  failing: { id: string; status: string; buckets: Bucket[]; detail: string }[];
}

const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : 100);

export function scorecard(corpus: readonly Fixture[], runs: readonly Run[]): Scorecard {
  const by = new Map(runs.map((r) => [r.id, r])), buckets: Record<string, number> = {}, failing: Scorecard["failing"] = [];
  let totals = 0, reconciled = 0, got = 0, want = 0, heads = 0, headsRight = 0;
  for (const f of corpus) {
    const r = by.get(f.id)!, bad = failures(f, r);
    if (!r.error && r.total === f.expectedTotalDueCents) { totals++; if (r.reconciles === "ok") reconciled++; }
    if (f.expectedSignedLineCents) { want += Math.max(f.expectedSignedLineCents.length, r.lines.length); got += matched(f.expectedSignedLineCents, r.lines); }
    for (const [exp, read] of [[f.expectedVendor, r.vendor], [f.expectedDate, r.date], [f.expectedCurrency, r.currency]]) if (exp !== null) { heads++; if (exp === read) headsRight++; }
    for (const b of bad) buckets[b] = (buckets[b] ?? 0) + 1;
    if (bad.length) failing.push({ id: f.id, status: f.status, buckets: bad, detail: r.error ?? `lines ${JSON.stringify(r.lines)} want ${JSON.stringify(f.expectedSignedLineCents)}; tax ${r.tax}/${f.expectedTaxCents}; total ${r.total}/${f.expectedTotalDueCents}; ${r.vendor}|${r.date}|${r.currency}${r.findings.length ? `; findings ${r.findings.join(",")}` : ""}` });
  }
  const clean = corpus.filter((f) => f.clean);
  return {
    cases: corpus.length, exactTotalPct: pct(totals, corpus.length), reconciledPct: pct(reconciled, corpus.length), lineAccuracyPct: pct(got, want), headerAccuracyPct: pct(headsRight, heads),
    cleanControls: clean.length, falsePositivePct: pct(clean.filter((f) => by.get(f.id)!.findings.length).length, clean.length),
    quantFlagsOnControls: clean.flatMap((f) => by.get(f.id)!.quantFlags.map((q) => `${f.id}:${q}`)), quantErrors: runs.reduce((s, r) => s + r.quantErrors.length, 0),
    buckets, failing,
  };
}

export function scorecardText(s: Scorecard): string {
  return [`cases ${s.cases}`, `exact total ${s.exactTotalPct}%`, `exact total and checksum passes ${s.reconciledPct}%`, `signed line accuracy ${s.lineAccuracyPct}%`, `vendor, date and currency ${s.headerAccuracyPct}%`,
    `false positives on ${s.cleanControls} clean controls ${s.falsePositivePct}%`, `quant flags on controls ${s.quantFlagsOnControls.length}: ${s.quantFlagsOnControls.join(" ") || "none"}`, `quant engine errors ${s.quantErrors}`,
    `buckets ${JSON.stringify(s.buckets)}`, ...s.failing.map((x) => `  ${x.status.padEnd(12)} ${x.id} [${x.buckets.join(",")}] ${x.detail}`)].join("\n");
}
