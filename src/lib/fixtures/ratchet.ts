/**
 * The ratchet: exact-cent match, sign accuracy and abstention may only hold or improve against the recorded baseline. Each is kept as
 * right-out-of-how-many, so dropping hard cases fails it too. A case that newly passes with wrong figures fails it by name.
 */
import type { Accuracy } from "./accuracy";

export interface Count { right: number; of: number }
export interface Measures { reconciliation: Count; signs: Count; abstention: Count & { silent: string[] } }
export type Baseline = Record<string, Partial<Measures>>;

const count = ({ right, of }: Count): Count => ({ right, of });
export const measures = (a: Accuracy): Measures => ({ reconciliation: count(a.reconciliation), signs: count(a.signs), abstention: { ...count(a.abstention), silent: [...a.abstention.silent].sort() } });

export function regressions(now: Baseline, base: Baseline): string[] {
  const out: string[] = [];
  for (const [set, was] of Object.entries(base)) {
    for (const [name, b] of Object.entries(was) as [keyof Measures, Count & { silent?: string[] }][]) {
      const n = now[set]?.[name] as (Count & { silent?: string[] }) | undefined;
      if (!n) { out.push(`${set} ${name}: not measured`); continue; }
      if (n.of < b.of) out.push(`${set} ${name}: ${n.of} cases, the baseline had ${b.of}`);
      // Fewer right, or a smaller share right, compared in whole numbers.
      if (n.right < b.right || n.right * b.of < b.right * n.of) out.push(`${set} ${name}: ${n.right}/${n.of}, the baseline is ${b.right}/${b.of}`);
      const fresh = n.silent?.filter((id) => !b.silent?.includes(id)) ?? [];
      if (fresh.length) out.push(`${set} ${name}: now passing with wrong figures: ${fresh.join(", ")}`);
    }
  }
  return out;
}
