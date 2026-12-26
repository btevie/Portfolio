/**
 * Offline: writes the synthetic golden corpus, and converts CORD/SROIE annotations you put in fixtures/external-raw/. Downloads nothing.
 *   npm run fixtures:ingest
 * Layout:  external-raw/cord/*.json        external-raw/sroie/box/<id>.txt + sroie/entities/<id>.txt
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fromCord, fromSroie } from "../src/lib/fixtures/convert";
import { syntheticCorpus } from "../src/lib/fixtures/generate";
import { privacyProblems } from "../src/lib/fixtures/privacy";
import { fixtureSchema, type Fixture } from "../src/lib/fixtures/schema";

const root = path.resolve(import.meta.dirname, "../fixtures"), golden = path.join(root, "golden"), raw = path.join(root, "external-raw"), out = path.join(raw, "normalized");
const write = (dir: string, f: Fixture) => writeFileSync(path.join(dir, `${f.id}.json`), JSON.stringify(fixtureSchema.parse(f), null, 2) + "\n");
const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return p === out ? [] : statSync(p).isDirectory() ? walk(p) : [p]; }) : []);

// The committed folder: only the generator writes here. Hand-made "anonymized" cases are left alone.
mkdirSync(golden, { recursive: true });
for (const file of readdirSync(golden).filter((f) => f.endsWith(".json"))) if (JSON.parse(readFileSync(path.join(golden, file), "utf8")).source === "synthetic") rmSync(path.join(golden, file));
const made = syntheticCorpus();
for (const f of made) {
  const problems = privacyProblems(JSON.stringify([f.input, f.eob]));
  if (problems.length) throw new Error(`${f.id} looks private (${problems.join(", ")}); not written.`);
  write(golden, f);
}

mkdirSync(out, { recursive: true });
const skipped: string[] = [];
let converted = 0;
for (const file of walk(raw)) {
  const rel = path.relative(raw, file).split(path.sep).join("/"), id = path.basename(file).replace(/\.\w+$/, "");
  let f: Fixture | null = null;
  try {
    if (/^cord\/.*\.json$/i.test(rel)) f = fromCord(id, JSON.parse(readFileSync(file, "utf8")));
    else if (/^sroie\/box\/.*\.txt$/i.test(rel)) {
      const keys = path.join(raw, "sroie/entities", path.basename(file));
      if (existsSync(keys)) f = fromSroie(id, readFileSync(file, "utf8"), JSON.parse(readFileSync(keys, "utf8")));
    } else if (/^sroie\/entities\//i.test(rel)) continue;
    if (f) { write(out, f); converted++; } else skipped.push(rel);
  } catch (e) { skipped.push(`${rel} (${e instanceof Error ? e.message : "unreadable"})`); }
}
console.log(`golden: ${made.length} synthetic cases. external: ${converted} converted, ${skipped.length} skipped.`);
if (skipped.length) console.log(`Skipped (images and PDFs need annotations; this script does no OCR):\n  ${skipped.slice(0, 20).join("\n  ")}`);
