"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { actions, useAppState } from "@/lib/data/store";
import { fmtDate } from "@/lib/format";
import type { BankTx } from "@/lib/payments/match";
import { matchSettlements, type Settlement } from "@/lib/payments/settle";
import { Button, Pill } from "@/components/ui";

const ACTION = { bill: "Mark paid", case: "Record money received", credit: "Record refund received" } as const;
const LIMIT = 20;

/** Statement rows that look like they close something still open. Each is recorded only when the person presses its button. */
export function StatementMatches({ outgoing, incoming }: { outgoing: BankTx[]; incoming: BankTx[] }) {
  const state = useAppState();
  const [spent, setSpent] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState(LIMIT);
  // A statement row that already settled one bill is not offered again for a second bill of the same vendor and amount.
  const rows = useMemo(() => matchSettlements(outgoing, incoming, state).filter((s) => !(s.kind === "bill" && spent.has(s.reference))), [outgoing, incoming, state, spent]);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  if (!rows.length && !done) return null;

  function apply(s: Settlement) {
    let problem: string | null = null;
    if (s.kind === "bill") actions.setInvoicePaymentStatus(s.targetId, "paid");
    else if (s.kind === "case") problem = actions.recordRecoveryEvent(s.targetId, { kind: "received", date: s.tx.date, amount: s.tx.amount, reference: s.reference });
    else { const r = actions.recordCreditSettlement(s.targetId, { kind: "refunded", amount: s.tx.amount, date: s.tx.date, reference: s.reference, confirmed: true }); problem = r.ok ? null : r.error; }
    if (!problem && s.kind === "bill") setSpent((p) => new Set(p).add(s.reference));
    setError(problem ?? "");
    setDone(problem ? "" : `Recorded for ${s.label}.`);
  }
  const href = (s: Settlement) => (s.kind === "case" ? `/disputes?case=${encodeURIComponent(s.targetId)}` : `/invoices/${s.targetId}`);

  return (
    <div className="rounded-xl bg-card p-4 ring-1 ring-border" data-testid="statement-matches">
      <h2 className="text-base font-semibold">Matches to record ({rows.length})</h2>
      <p className="mt-1 text-xs text-muted-foreground">Payments that fit unpaid bills, and money received that fits disputes or credit notes. Check each one; nothing is recorded until you press its button.</p>
      {done && <p role="status" className="mt-1 text-sm text-ok">{done}</p>}
      {error && <p role="alert" className="mt-1 text-sm text-bad">{error}</p>}
      <ul className="mt-2 divide-y divide-line text-sm">
        {rows.slice(0, shown).map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <span className="min-w-0 flex-1 basis-56">
              <span className="flex flex-wrap items-center gap-2"><Pill tone={s.strength === "strong" ? "ok" : "warn"}>{s.strength === "strong" ? "Strong match" : "Possible match"}</Pill><Link href={href(s)} className="font-medium text-primary hover:underline">{s.label}</Link></span>
              <span className="mt-0.5 block text-xs text-muted-foreground">{fmtDate(s.tx.date)}, {s.tx.description}. {s.reason}</span>
              {s.warning && <span className="block text-xs text-warn">{s.warning}</span>}
            </span>
            <span className="num font-semibold">{formatMoney(s.tx.amount, s.currency)}</span>
            <Button onClick={() => apply(s)}>{ACTION[s.kind]}</Button>
          </li>
        ))}
      </ul>
      {rows.length > shown && <div className="mt-2 flex items-center gap-3 text-xs text-muted-foreground"><span>{rows.length - shown} more not shown.</span><Button size="sm" onClick={() => setShown((n) => n + LIMIT)}>Show more</Button></div>}
    </div>
  );
}
