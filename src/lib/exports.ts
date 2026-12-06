/** The export actions, shared by the Data screen and the command palette. */
import type { AppState } from "./types";
import { downloadBlob, withBom } from "./download";
import { markBackedUp } from "./backup";
import { auditAll, auditAllUncached } from "./data/selectors";
import { baselinePolicy } from "./credits";
import { formatTiming, lastAudit, noteAudit } from "./diagnostics";
import { buildManifest, findingsCsv } from "./export-pack";
import { redactedBundleText } from "./data/redact-bundle";

export function downloadBackup(s: AppState): string {
  downloadBlob(JSON.stringify({ ...s, exportedAt: new Date().toISOString() }, null, 2), "overbill-backup.json", "application/json");
  markBackedUp();
  return "Backup downloaded.";
}

export async function downloadAccountantPack(s: AppState, includeMedical = false): Promise<string> {
  const { csv: plain, rows, medicalLeftOut } = findingsCsv(s, auditAll(s), { includeMedical });
  const csv = withBom(plain); // hash exactly the bytes that are saved
  downloadBlob(csv, "overbill-findings.csv", "text/csv");
  downloadBlob(await buildManifest(csv, rows), "overbill-manifest.json", "application/json");
  return rows ? `Exported ${rows} finding${rows === 1 ? "" : "s"} and a manifest with a file hash.${medicalLeftOut ? ` ${medicalLeftOut} on medical bills were left out. Tick "Include medical bills" to add them.` : ""}` : medicalLeftOut ? `Nothing to export: ${medicalLeftOut} finding${medicalLeftOut === 1 ? " is" : "s are"} on medical bills and were left out. Tick "Include medical bills" to add them.` : "No findings to export yet. The files hold only the header and manifest.";
}

export function downloadRedactedBundle(s: AppState): string {
  const { text, fidelity } = redactedBundleText(s);
  downloadBlob(text, "overbill-redacted.json", "application/json");
  return `Redacted copy downloaded. ${fidelity.matched} of ${fidelity.findings} findings reproduce with the same rule and amount. Look through it before sharing.`;
}

/** One uncached audit of everything, timed. */
export function timeAudit(s: AppState): string {
  const started = performance.now();
  auditAllUncached(s, baselinePolicy(s));
  noteAudit(performance.now() - started, s.invoices.length);
  return `Audit: ${formatTiming(lastAudit())}`;
}
