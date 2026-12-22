import { toProof } from "./proof";
import type { AuditItem, Engine, Outcome, QuantAuditInput } from "./types";
import type { Invoice } from "@/lib/types";

/** True when no number reachable inside `value` is NaN, or infinite under a key that does not document it. */
export function finiteEverywhere(value: unknown, infinite: ReadonlySet<string> = new Set(), key = "", seen = new Set<object>()): boolean {
  if (typeof value === "number") return Number.isFinite(value) || (infinite.has(key) && Math.abs(value) === Infinity);
  if (value === null || typeof value !== "object" || seen.has(value)) return true;
  seen.add(value);
  if (ArrayBuffer.isView(value)) return Array.from(value as unknown as ArrayLike<number>).every((v) => finiteEverywhere(v, infinite, key, seen));
  if (value instanceof Map || value instanceof Set) return [...value.values()].every((v) => finiteEverywhere(v, infinite, key, seen));
  return Object.entries(value).every(([k, v]) => finiteEverywhere(v, infinite, Array.isArray(value) ? key : k, seen));
}

/** Runs one engine. A throw or a non-finite figure becomes a status; neither ever reaches a verdict. */
export function runEngine(engine: Engine, input: QuantAuditInput, inv: Invoice): AuditItem {
  const base = { id: engine.id, level: engine.level, title: engine.title };
  let out: Outcome;
  try {
    out = engine.run(input, inv);
    if (out.status !== "ok") return { ...base, status: out.status, verdict: out.verdict };
    if (!finiteEverywhere(out.data, new Set(engine.infinite))) return { ...base, status: "degenerate_variance", verdict: "These figures do not vary enough, or are too extreme, to give a reliable number." };
    return { ...base, status: "ok", flag: !!out.flag, verdict: out.verdict, proof: toProof(out.data) };
  } catch (e) {
    return { ...base, status: "error", verdict: `This check could not run: ${e instanceof Error ? e.message : "unknown error"}.` };
  }
}
