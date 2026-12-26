import type { DriftDiff, DriftField } from "@/lib/ap/payee-drift";
import { changedAt, groupsOfFour } from "@/lib/changed-chars";

const LABEL: Record<DriftField, string> = { iban: "Account", accountSuffix: "Account", account: "Account", swift: "Bank (BIC)", method: "Method", payee: "Payee", taxId: "Tax number", remitEmail: "Remittance address" };

/** One changed payment detail. Account numbers are shown in full with each changed character marked, so a swap in the middle cannot hide. */
export function DriftLine({ d }: { d: DriftDiff }) {
  const label = LABEL[d.field];
  if (!d.full) return <p>{label}: expected {d.expected}, bill says {d.actual}. {d.note}</p>;
  const { expected, actual } = d.full, at = changedAt(expected, actual);
  const row = (name: string, value: string) => (
    <p className="flex flex-wrap items-baseline gap-x-2"><span className="w-20 shrink-0">{name}</span>
      <span className="num font-mono text-sm font-medium break-all">{groupsOfFour(value).map((g) => <span key={g.from} className="mr-1.5 inline-block">{[...g.text].map((ch, i) => (at.has(g.from + i) ? <mark key={i} className="rounded-sm bg-bad px-px font-bold text-background underline">{ch}</mark> : ch))}</span>)}</span>
    </p>
  );
  return (
    <div data-testid="drift-compare">
      <p className="font-semibold">{label}: {at.size} character{at.size === 1 ? "" : "s"} changed (number {[...at].slice(0, 8).map((i) => i + 1).join(", ")}{at.size > 8 ? "…" : ""})</p>
      {row("Expected", expected)}
      {row("Bill says", actual)}
      <p>{d.note}</p>
    </div>
  );
}
