"use client";
import Link from "next/link";
import { useState } from "react";
import { Button, fieldClass } from "@/components/ui";
import { useAudited } from "@/lib/data/hooks";
import { today } from "@/lib/data/selectors";
import { askLedger, EXAMPLES } from "@/lib/ledger-ask";

export function AskLedger({ initial = "" }: { initial?: string }) {
  const { state, audits } = useAudited();
  const [q, setQ] = useState(initial), [asked, setAsked] = useState(initial);
  const a = asked ? askLedger(asked, state, audits, today()) : null;
  return (
    <section aria-label="Ask your ledger" className="rounded-xl bg-card p-4">
      <form onSubmit={(e) => { e.preventDefault(); setAsked(q.trim()); }} className="flex gap-2"><input aria-label="Ask your ledger" className={fieldClass} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask your ledger: what is overdue?" /><Button type="submit" variant="primary">Ask</Button></form>
      {!a && <div className="mt-2 flex gap-1.5 overflow-x-auto">{EXAMPLES.slice(0, 3).map((x) => <button key={x} type="button" onClick={() => { setQ(x); setAsked(x); }} className="min-h-11 shrink-0 cursor-pointer rounded-full bg-muted px-3 text-xs sm:min-h-9">{x}</button>)}</div>}
      {a && <div aria-live="polite" className="mt-3 text-sm"><p>{a.text}</p><ul className="mt-2 flex flex-wrap gap-1.5">{a.citations.map((c) => <li key={c.href + c.label}><Link href={c.href} className="inline-flex min-h-9 items-center rounded-full bg-muted px-3 text-xs underline">{c.label}</Link></li>)}</ul><button type="button" onClick={() => { setQ(""); setAsked(""); }} className="mt-1 min-h-9 cursor-pointer text-xs text-muted-foreground">Clear</button></div>}
    </section>
  );
}
