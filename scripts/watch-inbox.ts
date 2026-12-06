/**
 * Watches a folder for new PDF, email and CSV bills, audits them on this computer and writes a triage report.
 *
 *   npm run watch:inbox -- <folder> [--state overbill-backup.json] [--out <folder>] [--once]
 *
 * Nothing is uploaded, and the watched files and the backup are only read.
 */
import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { createSeedState } from "../src/lib/data/seed";
import { parseStoredState } from "../src/lib/data/validate-state";
import { MAX_FILE_BYTES } from "../src/lib/extraction/types";
import { reportMarkdown, triageFile, WATCHED, type TriageItem } from "../src/lib/inbox/triage";
import type { AppState } from "../src/lib/types";

const POLL_MS = 2000;

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { state: { type: "string" }, out: { type: "string" }, once: { type: "boolean", default: false } } });
  const inbox = positionals[0];
  if (!inbox) throw new Error("Usage: npm run watch:inbox -- <folder> [--state backup.json] [--out <folder>] [--once]");
  const out = values.out ?? path.join(inbox, "overbill-reports");
  let state: AppState = { ...createSeedState(), vendors: [], invoices: [], contractRates: [], recovery: [], credits: [], decisions: {} };
  if (values.state) {
    const loaded = parseStoredState(await readFile(values.state, "utf8"));
    if (!loaded) throw new Error("That state file is not an unencrypted Overbill backup.");
    state = loaded.state;
  }
  await mkdir(out, { recursive: true, mode: 0o700 });
  const done = new Map<string, string>(), sizes = new Map<string, string>();
  const items = new Map<string, TriageItem>();
  let unsaved = false; // processed files whose report has not been written yet, so a failed write is retried

  async function scan() {
    for (const name of (await readdir(inbox)).sort()) {
      if (!WATCHED.test(name) || name.startsWith(".")) continue;
      const file = path.join(inbox, name);
      const info = await lstat(file).catch(() => null);
      if (!info?.isFile()) continue; // symlinks and folders are not followed
      const stamp = `${info.size}:${info.mtimeMs}`;
      if (done.get(name) === stamp) continue;
      // While watching, wait until a file has stopped changing, so a half-copied bill is not read.
      if (!values.once && sizes.get(name) !== stamp) { sizes.set(name, stamp); continue; }
      if (info.size > MAX_FILE_BYTES) items.set(name, { file: name, bucket: "failed", findings: [], notes: ["Larger than 10 MB"] });
      else {
        try {
          const r = await triageFile(name, await readFile(file), state);
          state = r.state; items.set(name, r.item);
        } catch (e) { console.error(`Could not read ${JSON.stringify(name)}: ${e instanceof Error ? e.message : e}`); continue; } // one bad file never stops the rest; it is tried again next scan
      }
      done.set(name, stamp); unsaved = true; // only once it has really been processed
      console.log(`${items.get(name)!.bucket.padEnd(8)} ${JSON.stringify(name)}`);
    }
    if (!unsaved) return;
    const all = [...items.values()], at = new Date().toISOString();
    await writeFile(path.join(out, "triage.json"), JSON.stringify({ generatedAt: at, items: all }, null, 2), { mode: 0o600 });
    await writeFile(path.join(out, "triage.md"), reportMarkdown(all, at), { mode: 0o600 });
    unsaved = false;
    console.log(`Report: ${path.join(out, "triage.md")}`);
  }

  if (values.once) { await scan(); return; }
  await scan().catch((e: unknown) => console.error(e instanceof Error ? e.message : e)); // a failed first report write is retried by the loop below
  console.log(`Watching ${inbox}. Press Ctrl+C to stop.`);
  const loop = () => setTimeout(() => void scan().catch((e: unknown) => console.error(e instanceof Error ? e.message : e)).finally(loop), POLL_MS);
  loop();
}

main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
