import { MAX_RECORDS } from "./data/validate-state";
import { bundlePartsProblem, inspectWorkspace, WORKSPACE_KIND } from "./guard/sovereignty";
import { bracketDepth, within } from "../security/budget";
import { safeJsonParse } from "./safe-json";

/**
 * Plain-words diagnosis of a file that could not be restored, run before anything is applied. Pure and deterministic:
 * the same text always gives the same reason, and `null` means the envelope looks right (the record-level check still runs).
 */
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const SECTIONS = ["invoices", "vendors", "contractRates", "recovery"] as const;
const NOTHING = " Nothing was changed.";

export function diagnoseState(x: unknown): string | null {
  if (!isObj(x)) return `That file is not an Overbill backup: expected one object, found ${Array.isArray(x) ? "a list" : "something else"}.${NOTHING}`;
  if (x.version === undefined) return `That file has no version number, so it is not an Overbill backup.${NOTHING}`;
  if (x.version !== 1) return typeof x.version === "number" && x.version > 1 ? `That backup comes from a newer version of Overbill (format ${x.version}). Update the app, then try again.${NOTHING}` : `That backup's format (${JSON.stringify(x.version)}) is not one Overbill can read.${NOTHING}`;
  for (const k of SECTIONS) {
    const v = x[k];
    if (v !== undefined && !Array.isArray(v)) return `The "${k}" part of that backup must be a list. The file may have been edited.${NOTHING}`;
    if (Array.isArray(v) && v.length > MAX_RECORDS[k]) return `That backup has ${v.length.toLocaleString("en-GB")} ${k}; the limit is ${MAX_RECORDS[k].toLocaleString("en-GB")}.${NOTHING}`;
  }
  if (x.settings !== undefined && !isObj(x.settings)) return `The "settings" part of that backup is not valid.${NOTHING}`;
  if (x.invoices === undefined && x.vendors === undefined) return `That backup has no invoices or vendors section.${NOTHING}`;
  return null;
}

/** Why a chosen file cannot be restored, in plain words. Always returns a message (a file that reaches here was already refused). */
export function explainBadBackup(raw: string): string {
  if (!raw.trim()) return `That file is empty.${NOTHING}`;
  const size = within("bytes", raw.length); if (!size.ok) return `${size.reason}${NOTHING}`;
  const depth = bracketDepth(raw); if (!depth.ok) return `${depth.reason}${NOTHING}`;
  let x: unknown;
  try { x = safeJsonParse(raw); } catch { return raw.trimStart().startsWith("{") ? `That file looks damaged or incomplete. Try another copy of your backup.${NOTHING}` : `That file is not an Overbill backup: it is not JSON.${NOTHING}`; }
  if (isObj(x) && x.kind === WORKSPACE_KIND) {
    const part = bundlePartsProblem(x);
    if (part) return `${part}${NOTHING}`;
    if (!isObj(x.state)) return `That workspace file has no invoice data in it.${NOTHING}`;
    const r = inspectWorkspace(raw);
    if (!r.ok) return r.message;
    return diagnoseState(JSON.parse(r.ws.state)) ?? `That workspace file could not be read.${NOTHING}`;
  }
  return diagnoseState(x) ?? `That file is not an Overbill backup.${NOTHING}`;
}
