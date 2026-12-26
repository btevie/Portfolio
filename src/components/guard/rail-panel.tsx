"use client";
import { fmtDate } from "@/lib/format";
import { senderName } from "@/lib/sender";
import { useMemo, useState } from "react";
import { Copy } from "lucide-react";
import { fieldClass } from "@/components/ui";
import { today } from "@/lib/data/selectors";
import { actions, useAppState } from "@/lib/data/store";
import { useSubStore } from "@/lib/subs/store";
import { copySensitive } from "@/lib/clipboard";
import { detectRailForInvoice, RAILS, RAIL_LABEL, railGuide, revocationNotice } from "@/lib/guard/rails";
import type { Sub } from "@/lib/subs/engine";
import type { Rail } from "@/lib/types";

/** Where this subscription is really paid, and how to switch it off there. Nothing is sent: the steps and the notice are for you. */
export function RailPanel({ s }: { s: Sub }) {
  const state = useAppState();
  const [copied, setCopied] = useState(false);
  const saved = state.guard?.rails?.[s.key];
  const guess = useMemo(() => detectRailForInvoice(state.invoices.find((i) => i.id === s.invoiceId)), [state.invoices, s.invoiceId]);
  const rail: Rail = saved ?? guess?.rail ?? "other";
  const g = railGuide(rail, s.name, s.currency);
  const id = `rail-${s.key.replace(/[^A-Za-z0-9]/g, "")}`;
  const cancelledOn = useSubStore().since[s.key];
  return (
    <div className="space-y-3 rounded-xl border border-line p-3 text-sm sm:p-4" data-testid="rail-panel">
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
        <label htmlFor={id} className="font-medium">How is it paid?</label>
        <select id={id} className={`${fieldClass} sm:!w-auto`} value={saved ?? ""} onChange={(e) => actions.setRail(s.key, (e.target.value || null) as Rail | null)}>
          <option value="">{guess ? `Detected: ${RAIL_LABEL[guess.rail]}` : "Not set"}</option>
          {RAILS.map((r) => <option key={r} value={r}>{RAIL_LABEL[r]}</option>)}
        </select>
        {!saved && guess && <span className="text-xs text-muted-foreground">Guessed because it {guess.why}. Pick one to confirm.</span>}
      </div>
      <div><p className="font-medium">{g.title}</p><ol className="mt-1 list-decimal space-y-1 pl-5 text-muted-foreground">{g.cancel.map((x) => <li key={x}>{x}</li>)}</ol></div>
      <div><p className="font-medium">Stop the payment route</p><ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">{g.revoke.map((x) => <li key={x}>{x}</li>)}</ul></div>
      <p className="text-muted-foreground"><span className="font-medium text-foreground">If it still charges you ({g.windowDays} days is typical):</span> {g.chargeback}</p>
      <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4">
        <button type="button" className="inline-flex min-h-11 cursor-pointer items-center gap-1 font-medium text-primary hover:underline" onClick={() => { void copySensitive(revocationNotice({ rail, name: s.name, sender: senderName(state.user), date: cancelledOn ?? today(), amount: String(s.amount), currency: s.currency })).then(() => setCopied(true)); }}><Copy aria-hidden className="size-4" />{copied ? "Notice copied" : "Copy payment-revocation notice"}</button>
        {cancelledOn && <span className="text-xs text-muted-foreground">Marked cancelled on {fmtDate(cancelledOn)}. A bill dated after that is flagged.</span>}
      </div>
    </div>
  );
}
