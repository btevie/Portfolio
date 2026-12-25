/**
 * Scores the reader on the golden corpus and the ambiguous photo reads: `npm run score:accuracy` (add --json for numbers only).
 * Runs locally, reads only the files in fixtures/, and sends nothing anywhere.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { accuracy, accuracyText, calibration, calibrationText, costScore, costText, slices, sliceText } from "../src/lib/fixtures/accuracy";
import { AMBIGUOUS } from "../src/lib/fixtures/ambiguous";
import { DAMAGED, mutate, SAME } from "../src/lib/fixtures/mutations";
import { runCorpus } from "../src/lib/fixtures/pipeline";
import { measures, regressions, type Baseline } from "../src/lib/fixtures/ratchet";
import { fixtureSchema } from "../src/lib/fixtures/schema";
import { shadowDiff, shadowText, templateSplit } from "../src/lib/fixtures/evaluation";

async function main() {
  const dir = path.resolve(__dirname, "../fixtures/golden");
  const golden = readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => fixtureSchema.parse(JSON.parse(readFileSync(path.join(dir, f), "utf8"))));
  const runs = await runCorpus(golden), doubtful = await runCorpus(AMBIGUOUS);
  const result = accuracy(golden, runs, AMBIGUOUS, doubtful);
  const all = [...golden, ...AMBIGUOUS], allRuns = [...runs, ...doubtful];
  // --check fails on any regression against the recorded baseline; --update records a new one (review the diff before committing it).
  if (process.argv.includes("--check") || process.argv.includes("--update")) {
    const same = mutate(golden, SAME), damaged = mutate(golden, DAMAGED);
    const mutated = measures(accuracy(same, await runCorpus(same), damaged, await runCorpus(damaged)));
    const now: Baseline = { golden: measures(result), mutated };
    const file = path.resolve(__dirname, "../fixtures/accuracy-baseline.json");
    if (process.argv.includes("--update")) { writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`); console.log(JSON.stringify(now, null, 2)); return; }
    const worse = regressions(now, JSON.parse(readFileSync(file, "utf8")) as Baseline);
    console.log(worse.length ? `accuracy ratchet FAILED\n${worse.map((w) => `  - ${w}`).join("\n")}` : "accuracy ratchet passed");
    process.exitCode = worse.length ? 1 : 0;
    return;
  }
  // --snapshot <file> saves this reading; --shadow <file> reports how the current reader differs from a saved one, and never fails.
  const after = (flag: string) => { const i = process.argv.indexOf(flag); return i < 0 ? undefined : process.argv[i + 1]; };
  const save = after("--snapshot"), shadow = after("--shadow");
  if (save) { writeFileSync(save, JSON.stringify(allRuns)); console.log(`saved ${allRuns.length} readings to ${save}`); return; }
  if (shadow) { console.log(shadowText(shadowDiff(JSON.parse(readFileSync(shadow, "utf8")), allRuns))); return; }
  const split = templateSplit(golden);
  const side = (list: typeof golden) => { const a = accuracy(list, list.map((f) => runs.find((r) => r.id === f.id)!), [], []); return { cases: list.length, lines: a.lines, reconciliation: a.reconciliation, signs: a.signs }; };
  const disjoint = { templates: split.templates, dev: side(split.dev), heldOut: side(split.heldOut) };
  const cost = costScore(all, allRuns);
  const sliced = slices(golden, runs), buckets = calibration(all, allRuns);
  console.log(process.argv.includes("--json") ? JSON.stringify({ ...result, cost, slices: sliced, calibration: buckets, templates: disjoint })
    : `golden cases ${golden.length}, ambiguous photo reads ${AMBIGUOUS.length} more\n${accuracyText(result)}\n${costText(cost)}\n\nby slice (golden cases)\n${sliceText(sliced)}\n\nline confidence against truth (golden and ambiguous)\n${calibrationText(buckets)}\n\ntemplate-disjoint (${disjoint.templates} layouts)\n${(["dev", "heldOut"] as const).map((k) => `  ${k.padEnd(8)} ${disjoint[k].cases} cases  line F1 ${disjoint[k].lines.f1}%  reconciled ${disjoint[k].reconciliation.pct}%`).join("\n")}`);
}
// The corpus run leaves handles open, so leave once everything printed has been flushed.
main().catch((e: unknown) => { console.error(e); process.exitCode = 1; }).finally(() => process.stdout.write("", () => process.stderr.write("", () => process.exit(process.exitCode ?? 0))));
