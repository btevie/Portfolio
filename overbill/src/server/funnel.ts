import { chmodSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DATA_DIR } from "./db";

/**
 * An anonymous visit funnel: how many visits reached each step, per day. Nothing identifies a person or a bill: no cookie, no IP, no user
 * agent, no id, no amounts. Each row is just (day, step, count). Off unless the operator sets OVERBILL_FUNNEL=1.
 */
export const FUNNEL_STEPS = ["landed", "dropped", "saw_findings", "copied_note"] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];
export const funnelOn = (): boolean => process.env.OVERBILL_FUNNEL === "1";
export const isStep = (s: unknown): s is FunnelStep => typeof s === "string" && (FUNNEL_STEPS as readonly string[]).includes(s);

let db: DatabaseSync | null = null;
function open(): DatabaseSync {
  if (db) return db;
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(DATA_DIR, "overbill-funnel.sqlite");
  const d = new DatabaseSync(file);
  try { chmodSync(file, 0o600); } catch { /* filesystems without POSIX modes */ }
  d.exec("CREATE TABLE IF NOT EXISTS funnel (day TEXT NOT NULL, step TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, step))");
  return (db = d);
}
const today = (now = new Date()) => now.toISOString().slice(0, 10);

export function recordStep(step: FunnelStep, now = new Date()): void {
  open().prepare("INSERT INTO funnel (day, step, n) VALUES (?, ?, 1) ON CONFLICT(day, step) DO UPDATE SET n = n + 1").run(today(now), step);
}

/** Counts per day for the last `days` days, newest first. */
export function funnelSummary(days = 30, now = new Date()): { day: string; counts: Record<FunnelStep, number> }[] {
  const since = today(new Date(now.getTime() - (days - 1) * 86_400_000));
  const rows = open().prepare("SELECT day, step, n FROM funnel WHERE day >= ? AND day <= ? ORDER BY day DESC").all(since, today(now)) as { day: string; step: string; n: number }[];
  const byDay = new Map<string, Record<FunnelStep, number>>();
  for (const r of rows) {
    if (!isStep(r.step)) continue;
    const c = byDay.get(r.day) ?? { landed: 0, dropped: 0, saw_findings: 0, copied_note: 0 };
    c[r.step] = r.n; byDay.set(r.day, c);
  }
  return [...byDay].map(([day, counts]) => ({ day, counts }));
}
