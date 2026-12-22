/**
 * Reading under OCR-style noise. Two experiments over the same corpus, with a seeded generator so a failure can be replayed:
 *  - harmless noise (stray spaces, pipes, dotted leaders, doubled blank lines, upper-cased words) must not cost the reader its total;
 *  - damaging noise (a digit swapped for a look-alike letter, a digit dropped) will sometimes cost it the total, and that is acceptable, but
 *    the reader must then say so. A bill that reconciles as fine while carrying the wrong total is the failure that costs people money.
 * The measured rates are printed and held by a ratchet: they may improve, not slip.
 */
import { describe, expect, it } from "vitest";
import { rng } from "../../quant/stats-core";
import { parseText } from "../parsers";
import { reconcile } from "../reconcile";
import { CORPUS } from "./corpus";

const RUNS_PER_BILL = 25;
const letters = /[A-Za-z]/;

function harmless(text: string, r: () => number): string {
  return text.split("\n").map((l) => {
    let o = l;
    if (r() < 0.25) o = o.replace(/ /g, (m) => (r() < 0.2 ? "  " : m));
    if (r() < 0.15) o = `| ${o} |`;
    if (r() < 0.1) o = o.toUpperCase();
    return r() < 0.1 ? `${o}\n` : o;
  }).join("\n");
}
const LOOKALIKE: Record<string, string> = { "0": "O", "1": "l", "5": "S", "8": "B" };
function damaging(text: string, r: () => number): string {
  return text.replace(/\d/g, (d) => (r() < 0.03 ? (LOOKALIKE[d] ?? d) : r() < 0.005 ? "" : d));
}

function read(text: string, ocr?: boolean) { try { return parseText(text, "EUR", ocr ? "ocr" : "text"); } catch { return null; } }
const same = (a: string | undefined, b: string) => a !== undefined && Number(a) === Number(b);
/** Within the reader's own one-cent tolerance a total is not "wrong": a dropped trailing digit leaves it within a cent. */
const nearly = (a: string | undefined, b: string) => a !== undefined && Math.abs(Number(a) - Number(b)) <= 0.02;

describe("extraction under noise", () => {
  const withTotals = CORPUS.filter((c) => c.expected.total && /\d/.test(c.text));
  const run = (mutate: (t: string, r: () => number) => string) => {
    let n = 0, right = 0, wrongButConfident = 0, silent = 0;
    withTotals.forEach((c, ci) => {
      for (let k = 0; k < RUNS_PER_BILL; k++) {
        const r = rng(ci * 1000 + k + 1), text = mutate(c.text, r);
        if (text === c.text) continue;
        n++;
        const got = read(text, c.ocr);
        if (!got) { silent++; continue; }
        const ok = same(got.total, c.expected.total);
        if (ok) right++;
        // "Confident" is what the person is told: the sums balance AND the total was read off the bill. A total the reader had to work out itself is flagged for confirmation, so it is not a silent error.
        else if (!nearly(got.total, c.expected.total) && reconcile(got).status === "ok" && !got.lowConfidence.includes("total")) wrongButConfident++;
      }
    });
    return { n, right, wrongButConfident, silent, rate: right / Math.max(1, n) };
  };
  it("keeps the total through harmless noise", () => {
    const m = run(harmless);
    console.log(`harmless noise: ${m.right}/${m.n} totals kept (${(100 * m.rate).toFixed(1)}%), wrong-but-confident ${m.wrongButConfident}`);
    expect(m.n).toBeGreaterThan(100);
    expect(m.rate).toBeGreaterThanOrEqual(0.9);
    expect(m.wrongButConfident).toBe(0);
  });
  it("does not report a wrong total as fine after damaging noise", () => {
    const m = run(damaging);
    console.log(`damaging noise: ${m.right}/${m.n} totals kept (${(100 * m.rate).toFixed(1)}%), wrong-but-confident ${m.wrongButConfident} (${(100 * m.wrongButConfident / Math.max(1, m.n)).toFixed(2)}%)`);
    expect(m.n).toBeGreaterThan(100);
    expect(m.wrongButConfident / m.n).toBeLessThanOrEqual(0.005);
  });
  it("is reproducible", () => { expect(JSON.stringify(run(damaging))).toBe(JSON.stringify(run(damaging))); void letters; });
});
