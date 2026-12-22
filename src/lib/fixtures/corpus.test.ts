/**
 * The golden-corpus gate. A verified case must be read to the cent, signs included, pass the checksum and, if it is a clean control,
 * raise nothing. SCORECARD=1 prints the scorecard; EXTERNAL=1 also scores fixtures/external-raw/normalized without gating on it.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { syntheticCorpus } from "./generate";
import { runCorpus, type Run } from "./pipeline";
import { privacyProblems } from "./privacy";
import { failures, scorecard, scorecardText } from "./scorecard";
import { fixtureSchema, type Fixture } from "./schema";

const root = path.resolve(import.meta.dirname, "../../../fixtures");
const load = (dir: string): Fixture[] => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => fixtureSchema.parse(JSON.parse(readFileSync(path.join(dir, f), "utf8")))) : []);
const golden = load(path.join(root, "golden"));

describe("golden corpus", () => {
  let runs: Run[] = [];
  beforeAll(async () => {
    runs = await runCorpus(golden);
    if (process.env.SCORECARD) process.stdout.write(`\n${scorecardText(scorecard(golden, runs))}\n`);
    const external = process.env.EXTERNAL ? load(path.join(root, "external-raw/normalized")) : [];
    if (external.length) process.stdout.write(`\nEXTERNAL (not gating)\n${scorecardText(scorecard(external, await runCorpus(external)))}\n`);
  }, 120_000);

  it("is not empty and matches the generator, so no unexplained document is committed", () => {
    const made = syntheticCorpus();
    expect(golden.filter((f) => f.source === "synthetic")).toEqual(made);
    expect(golden.every((f) => f.source === "synthetic" || f.source === "anonymized")).toBe(true);
  });
  it("holds no account numbers, IBANs, e-mail addresses, phone numbers or addresses", () => {
    expect(golden.flatMap((f) => privacyProblems(JSON.stringify([f.input, f.eob])).map((p) => `${f.id}: ${p}`))).toEqual([]);
  });
  it("reads every verified case to the cent", () => {
    const bad = golden.filter((f) => f.status === "verified").flatMap((f) => { const b = failures(f, runs.find((r) => r.id === f.id)!); return b.length ? [`${f.id}: ${b.join(", ")}`] : []; });
    expect(bad).toEqual([]);
  });
  it("still cannot read the needs-review cases: one that passes must be promoted to verified", () => {
    expect(golden.filter((f) => f.status === "needs-review" && !failures(f, runs.find((r) => r.id === f.id)!).length).map((f) => f.id)).toEqual([]);
  });
  it("never passes the checksum with a wrong total, apart from the one documented balance policy", () => {
    // carry-unpaid-balance: see its reviewNote. Any other case here is a confidently wrong total.
    expect(golden.filter((f) => { const r = runs.find((x) => x.id === f.id)!; return r.reconciles === "ok" && r.total !== f.expectedTotalDueCents; }).map((f) => f.id)).toEqual(["carry-unpaid-balance"]);
  });
  it("runs every quant engine without a fault", () => { expect(runs.flatMap((r) => r.quantErrors.map((e) => `${r.id}: ${e}`))).toEqual([]); });
});
