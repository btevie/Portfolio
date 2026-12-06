/**
 * Schema 3 guard for partly filled saves and backups: adds what is absent, never replaces or removes what is there.
 * Safe to run any number of times. Anything present but malformed is left for the validator to judge.
 * Only a version-1 save that still has its invoice list qualifies; without invoices there is nothing to prove it is ours.
 */
type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);

export function fillMissing(d: Obj): Obj {
  if (!isObj(d) || d.version !== 1 || !Array.isArray(d.invoices)) return d;
  const out: Obj = { ...d };
  for (const k of ["vendors", "contractRates", "recovery", "credits"]) if (out[k] === undefined || out[k] === null) out[k] = [];
  if (out.decisions === undefined || out.decisions === null) out.decisions = {};
  return out;
}

/** Settings saved partly: each missing field, one level deep, comes from the defaults. */
export function fillSettings(saved: unknown, defaults: object): Obj {
  const base = defaults as Obj;
  if (!isObj(saved)) return saved === undefined || saved === null ? base : (saved as Obj);
  const out: Obj = { ...base, ...saved };
  for (const [k, v] of Object.entries(base)) if (isObj(v) && (saved[k] === undefined || isObj(saved[k]))) out[k] = { ...v, ...(saved[k] as Obj | undefined) };
  return out;
}
