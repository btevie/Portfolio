import { describe, expect, it } from "vitest";
import { parseText } from "../parsers";
import { reconcile } from "../reconcile";
import { cleanOcrLines } from "../ocr-clean";
import { pdfLinesToText } from "../pdf-layout";
import { isCreditDocument } from "../credit";
import { CORPUS } from "./corpus";

/**
 * Scores the on-device reader (regex path) against the corpus, field by field, and prints what it got wrong.
 * It also checks the "wrong but confident" rate: a bill that reconciles must not carry a wrong total.
 * The thresholds are a ratchet: raise them when the reader improves, never lower them to make a change pass.
 */
const FIELDS = ["vendor", "number", "date", "dueDate", "currency", "total", "tax", "lines"] as const;
const MIN: Record<(typeof FIELDS)[number], number> = { vendor: 0.95, number: 0.95, date: 0.95, dueDate: 0.95, currency: 0.95, total: 0.95, tax: 0.95, lines: 0.95 };

describe("extraction eval (regex path)", () => {
  const score = Object.fromEntries(FIELDS.map((f) => [f, { ok: 0, n: 0 }])) as Record<(typeof FIELDS)[number], { ok: number; n: number }>;
  const misses: string[] = [];
  let wrongButConfident = 0;

  for (const c of CORPUS) {
    let got: ReturnType<typeof parseText> | null = null;
    try { got = parseText(c.ocr ? pdfLinesToText(cleanOcrLines(c.text.split("\n"))) : c.text, "EUR", c.ocr ? "ocr" : "text"); } catch (e) { misses.push(`${c.name}: THREW ${(e as Error).message.slice(0, 60)}`); }
    const actual: Record<(typeof FIELDS)[number], string | undefined> = {
      vendor: got?.vendorName, number: got?.number, date: got?.date, dueDate: got?.dueDate, currency: got?.currency,
      total: got?.total, tax: got?.taxAmount, lines: got?.lines.map((l) => l.total).join(","),
    };
    const want: Partial<Record<(typeof FIELDS)[number], string | undefined>> = { ...c.expected, lines: c.expected.lines.join(","), tax: c.expected.tax };
    for (const f of FIELDS) {
      if (want[f] === undefined) continue;
      score[f].n++;
      const same = f === "vendor" ? actual[f]?.toLowerCase() === want[f]!.toLowerCase() : f === "total" || f === "tax" ? Number(actual[f]) === Number(want[f]) : actual[f] === want[f];
      if (same) score[f].ok++; else misses.push(`${c.name} · ${f}: got "${actual[f] ?? ""}", want "${want[f]}"`);
    }
    if (got && reconcile(got).status === "ok" && Number(got.total) !== Number(c.expected.total)) { wrongButConfident++; misses.push(`${c.name}: RECONCILES BUT TOTAL IS WRONG`); }
  }

  it("meets the per-field floor", () => {
    const table = FIELDS.map((f) => `${f.padEnd(9)} ${score[f].ok}/${score[f].n}  ${(score[f].n ? (100 * score[f].ok) / score[f].n : 100).toFixed(0)}%`).join("\n");
    console.log(`\nExtraction eval (${CORPUS.length} bills)\n${table}\nwrong-but-confident: ${wrongButConfident}\n${misses.length ? "Misses:\n" + misses.join("\n") : "No misses."}\n`);
    for (const f of FIELDS) if (score[f].n) expect(score[f].ok / score[f].n, f).toBeGreaterThanOrEqual(MIN[f]);
  });
  it("never reconciles with a wrong total", () => { expect(wrongButConfident).toBe(0); });
  it("keeps credit notes flagged as credits", () => { for (const c of CORPUS.filter((x) => /creditnota/i.test(x.name))) expect(isCreditDocument(c.text), c.name).toBe(true); });
});
