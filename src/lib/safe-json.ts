/**
 * JSON from outside the app (backups, restored storage, AI answers) is untrusted. Keys that can reach an object's prototype are
 * dropped at every depth while parsing, so a later spread, merge or assignment can never be steered by them.
 */
const FORBIDDEN = new Set(["__proto__", "constructor", "prototype"]);
export const isForbiddenKey = (k: string) => FORBIDDEN.has(k);

export function safeJsonParse(text: string): unknown {
  return JSON.parse(text, (k, v) => (FORBIDDEN.has(k) ? undefined : v));
}

/** Same protection for a value that is already parsed: returns a deep copy without the forbidden keys. */
export function stripForbiddenKeys<T>(value: T, depth = 0): T {
  if (depth > 64 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => stripForbiddenKeys(v, depth + 1)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (!FORBIDDEN.has(k)) out[k] = stripForbiddenKeys(v, depth + 1);
  return out as T;
}
