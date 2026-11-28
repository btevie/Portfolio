import { describe, expect, it } from "vitest";
import { aiExtractInvoice } from "../../../billAuditor";
import { reconcile } from "../reconcile";
import { CORPUS } from "./corpus";

/**
 * Scores the optional local AI reader on the same corpus. Slow and model-dependent, so it only runs on request:
 *   OVERBILL_EVAL_LLM=1 OVERBILL_LOCAL_MODEL=qwen2.5:7b npx vitest run src/lib/extraction/eval/llm
 * Compare models by running it once per model and reading the printed table. Needs Ollama running locally.
 */
const on = process.env.OVERBILL_EVAL_LLM === "1";

describe.skipIf(!on)("extraction eval (local AI)", () => {
  it("prints per-field accuracy and reconciliation rate", async () => {
    const f = { vendor: [0, 0], total: [0, 0], tax: [0, 0], lines: [0, 0], date: [0, 0] } as Record<string, number[]>;
    let reconciled = 0, wrongButConfident = 0;
    const started = Date.now();
    for (const c of CORPUS) {
      const got = await aiExtractInvoice(c.text, "text").catch(() => null);
      const hit = (k: string, ok: boolean, wanted: unknown) => { if (wanted === undefined) return; f[k][1]++; if (ok) f[k][0]++; };
      hit("vendor", got?.vendorName.toLowerCase() === c.expected.vendor?.toLowerCase(), c.expected.vendor);
      hit("total", Number(got?.total) === Number(c.expected.total), c.expected.total);
      hit("tax", Number(got?.taxAmount) === Number(c.expected.tax), c.expected.tax);
      hit("lines", got?.lines.map((l) => l.total).join(",") === c.expected.lines.join(","), c.expected.lines);
      hit("date", got?.date === c.expected.date, c.expected.date);
      if (got && reconcile(got).status === "ok") { reconciled++; if (Number(got.total) !== Number(c.expected.total)) wrongButConfident++; }
    }
    const secs = ((Date.now() - started) / 1000 / CORPUS.length).toFixed(1);
    console.log(`\nLocal AI eval · model ${process.env.OVERBILL_LOCAL_MODEL || "llama3.2"} · ${CORPUS.length} bills · ${secs}s per bill\n` +
      Object.entries(f).map(([k, [a, n]]) => `${k.padEnd(7)} ${a}/${n}`).join("\n") + `\nreconciled ${reconciled}/${CORPUS.length} · wrong-but-confident ${wrongButConfident}\n`);
    expect(wrongButConfident).toBe(0);
  }, 900_000);
});
