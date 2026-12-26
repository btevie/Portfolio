import type { Proof } from "./types";

const MAX_LIST = 40, MAX_DEPTH = 6;

/** An engine's raw output as plain JSON: long lists are cut and say so, so a stored result stays small. */
export function toProof(v: unknown, depth = 0): Proof {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean" || typeof v === "string") return v;
  if (typeof v === "number") return Number.isFinite(v) ? (Object.is(v, -0) ? 0 : v) : String(v);
  if (typeof v === "bigint") return v.toString();
  if (typeof v !== "object") return null;
  if (depth >= MAX_DEPTH) return "…";
  if (v instanceof Map) return toProof(Object.fromEntries(v), depth);
  if (v instanceof Set) return toProof([...v], depth);
  if (ArrayBuffer.isView(v)) return toProof(Array.from(v as unknown as ArrayLike<number>), depth);
  if (Array.isArray(v)) {
    const out = v.slice(0, MAX_LIST).map((x) => toProof(x, depth + 1));
    return v.length > MAX_LIST ? [...out, `… ${v.length - MAX_LIST} more`] : out;
  }
  // A Decimal carries its value in its own JSON form.
  const json = (v as { toJSON?: () => unknown }).toJSON;
  if (typeof json === "function") return toProof(json.call(v), depth);
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && typeof x !== "function").map(([k, x]) => [k, toProof(x, depth + 1)]));
}
