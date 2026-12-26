/**
 * The audit trail of agent runs: a hash chain (see ../tamper-log). It is tamper-evident, not tamper-proof: anyone with the
 * browser can delete or rebuild it, so keep an exported head hash elsewhere if you need to prove it was not rebuilt.
 * Events carry bill ids, agent names and outcomes only: no vendor names, amounts or bill text.
 */
import { appendEntry, GENESIS, parseLog, verifyEntries, type TamperEntry } from "../tamper-log";

export const JOURNAL_KEY = "overbill:agent-journal";
export const MAX_ENTRIES = 2000;

export function loadJournal(): TamperEntry[] | "unreadable" {
  try {
    const text = localStorage.getItem(JOURNAL_KEY);
    return text ? parseLog(text) : [];
  } catch { return "unreadable"; }
}

/** Adds one run's events. A full journal starts a new segment that names the old head; a broken one is never overwritten. */
export async function appendRun(events: readonly { event: Record<string, unknown>; at: string }[]): Promise<{ saved: boolean; head: string }> {
  const loaded = loadJournal();
  if (loaded === "unreadable" || (await verifyEntries(loaded)) !== -1) return { saved: false, head: GENESIS };
  let log = loaded;
  if (log.length && log.length + events.length > MAX_ENTRIES) log = await appendEntry([], { type: "segment_started", previousHead: log[log.length - 1].hash, previousEntries: log.length }, events[0].at);
  for (const e of events) log = await appendEntry(log, e.event, e.at);
  const head = log.length ? log[log.length - 1].hash : GENESIS;
  try { localStorage.setItem(JOURNAL_KEY, JSON.stringify(log)); return { saved: true, head }; }
  catch { return { saved: false, head }; }
}
