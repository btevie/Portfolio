/** Freezes an object and everything inside it. Used on security settings, rule lists and allowlists so no later code (or injected script) can edit them in place. */
export function deepFreeze<T>(value: T, depth = 0): T {
  if (depth > 16 || value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const v of Object.values(value as object)) deepFreeze(v, depth + 1);
  return value;
}
