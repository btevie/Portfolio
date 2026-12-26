/**
 * Two guards on the accuracy numbers. Template-disjoint slices: cases that share a layout always land on the same side, so a
 * reader tuned on one bill cannot score on its twin. Shadow mode: two readings of the same cases, reported side by side and never gating.
 */
import { sha256Hex } from "../state-ledger";
import type { Run } from "./pipeline";
import type { Fixture } from "./schema";

/** The shape of a document: figures and names removed, repeated rows collapsed. */
export function templateOf(text: string): string {
  const rows = text.split("\n").map((r) => r.trim().toLowerCase().replace(/\d+/g, "9").replace(/9(?:[.,' ]9)+/g, "9").replace(/\p{L}+(?:[ \-&']+\p{L}+)*/gu, "a")).filter(Boolean);
  return sha256Hex(rows.filter((r, i) => r !== rows[i - 1]).join("\n")).slice(0, 16);
}

export interface Split { dev: Fixture[]; heldOut: Fixture[]; templates: number }
/** About one template in `every` is held out, chosen by its hash, so adding cases never moves an old template across. */
export function templateSplit(corpus: readonly Fixture[], every = 3): Split {
  const out: Split = { dev: [], heldOut: [], templates: 0 };
  const seen = new Set<string>();
  for (const f of corpus) {
    const t = templateOf(f.input.text);
    seen.add(t);
    (parseInt(t.slice(0, 8), 16) % every === 0 ? out.heldOut : out.dev).push(f);
  }
  return { ...out, templates: seen.size };
}

const FIELDS = ["error", "vendor", "number", "date", "currency", "lines", "tax", "total", "reconciles", "doubts", "findings"] as const;
export interface Diff { id: string; field: (typeof FIELDS)[number] | "case"; before: string; after: string }
const show = (v: unknown) => (v === undefined ? "" : JSON.stringify(v));

export function shadowDiff(before: readonly Run[], after: readonly Run[]): Diff[] {
  const old = new Map(before.map((r) => [r.id, r])), now = new Set(after.map((r) => r.id));
  const out: Diff[] = before.filter((r) => !now.has(r.id)).map((r) => ({ id: r.id, field: "case", before: "present", after: "missing" }));
  for (const r of after) {
    const p = old.get(r.id);
    if (!p) { out.push({ id: r.id, field: "case", before: "missing", after: "present" }); continue; }
    for (const field of FIELDS) if (show(p[field]) !== show(r[field])) out.push({ id: r.id, field, before: show(p[field]), after: show(r[field]) });
  }
  return out;
}

export const shadowText = (diffs: readonly Diff[]) => diffs.length ? [`shadow mode: ${diffs.length} difference${diffs.length === 1 ? "" : "s"} (reported only)`, ...diffs.map((d) => `  ${d.id} ${d.field}: ${d.before} -> ${d.after}`)].join("\n") : "shadow mode: no differences";
