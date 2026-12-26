import { canonical, sha256Hex } from "../state-ledger";
import { neutralizeCell } from "../csv-safe";
import type { WorkpaperEntry, WorkpaperKind } from "../types";

export const WORKPAPER_GENESIS = "0".repeat(64);
export const WORKPAPER_MAX = 3000;

export interface WorkpaperInput { kind: WorkpaperKind; ref: string; summary: string; detail?: WorkpaperEntry["detail"] }

const body = (e: Pick<WorkpaperEntry, "seq" | "at" | "kind" | "ref" | "summary" | "detail" | "prev">) => canonical({ seq: e.seq, at: e.at, kind: e.kind, ref: e.ref, summary: e.summary, detail: e.detail, prev: e.prev });

/** Appends one entry; each commits to the one before it. Oldest entries drop past the cap, and the chain still verifies from the first one kept. */
export function appendWorkpaper(log: readonly WorkpaperEntry[], input: WorkpaperInput, at: string): WorkpaperEntry[] {
  const last = log[log.length - 1];
  const seq = last ? last.seq + 1 : 0;
  const prev = last ? last.hash : WORKPAPER_GENESIS;
  const e = { seq, at, kind: input.kind, ref: input.ref.slice(0, 120), summary: input.summary.slice(0, 300), detail: JSON.parse(JSON.stringify(input.detail ?? {})) as WorkpaperEntry["detail"], prev };
  const next = [...log, { ...e, hash: sha256Hex(body(e)) }];
  return next.length > WORKPAPER_MAX ? next.slice(next.length - WORKPAPER_MAX) : next;
}

/** The log without the entries `drop` names, re-linked so it still verifies from its first entry. */
export function rechainWorkpaper(log: readonly WorkpaperEntry[], drop: (e: WorkpaperEntry) => boolean): WorkpaperEntry[] {
  let out: WorkpaperEntry[] = [];
  for (const e of log) if (!drop(e)) out = appendWorkpaper(out, { kind: e.kind, ref: e.ref, summary: e.summary, detail: e.detail }, e.at);
  return out;
}

/** Index of the first entry that does not check out, or -1. A log cut from the front still verifies from its first entry. */
export function verifyWorkpaper(log: readonly WorkpaperEntry[]): number {
  for (let i = 0; i < log.length; i++) {
    const e = log[i];
    if (i > 0 && (e.seq !== log[i - 1].seq + 1 || e.prev !== log[i - 1].hash)) return i;
    if (i === 0 && e.seq === 0 && e.prev !== WORKPAPER_GENESIS) return 0;
    if (sha256Hex(body(e)) !== e.hash) return i;
  }
  return -1;
}

/** True when the newest entry for this kind and reference already carries this digest, so an unchanged evaluation is not logged twice. */
export function alreadyLogged(log: readonly WorkpaperEntry[], kind: WorkpaperKind, ref: string, digest: string): boolean {
  for (let i = log.length - 1; i >= 0; i--) if (log[i].kind === kind && log[i].ref === ref) return log[i].detail.digest === digest;
  return false;
}

export const digestOf = (v: unknown): string => sha256Hex(canonical(v)).slice(0, 16);

const csvCell = (v: string) => neutralizeCell(v).replace(/"/g, '""');
/** The log as CSV, oldest first. Cells that a spreadsheet could read as a formula are neutralised. */
export function workpaperCsv(log: readonly WorkpaperEntry[]): string {
  const rows = log.map((e) => [e.seq, e.at, e.kind, e.ref, e.summary, JSON.stringify(e.detail), e.hash].map((c) => `"${csvCell(String(c))}"`).join(","));
  return ["seq,at,kind,ref,summary,detail,hash", ...rows].join("\n");
}
