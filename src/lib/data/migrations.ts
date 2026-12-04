/** Saved-data schema. To change the shape: bump SCHEMA_VERSION and add the step that upgrades from the previous number. */
export const SCHEMA_VERSION = 1;
type Raw = Record<string, unknown>;
export type Migrations = Record<number, (old: Raw) => Raw>;
const MIGRATIONS: Migrations = {};

const versionOf = (x: unknown): number | null => {
  const v = typeof x === "object" && x !== null ? (x as Raw).version : null;
  return Number.isInteger(v) ? (v as number) : null;
};

/** Upgrades stored data one step at a time. Null when it cannot be upgraded; the input is never edited. */
export function migrate(x: unknown, to = SCHEMA_VERSION, steps: Migrations = MIGRATIONS): Raw | null {
  let v = versionOf(x);
  if (v === null || v > to) return null;
  let out = x as Raw;
  while (v < to) {
    const step: Migrations[number] | undefined = steps[v];
    if (!step) return null;
    out = { ...step(out), version: ++v };
  }
  return out;
}

/** True when the data was written by a newer Overbill than this one: it must be left exactly as it is. */
export function isNewerSchema(raw: string): boolean {
  try { return (versionOf(JSON.parse(raw)) ?? 0) > SCHEMA_VERSION; } catch { return false; }
}
