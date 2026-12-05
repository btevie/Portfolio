"use client";
import { useState } from "react";
import { Button, Disclosure, fieldClass } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { copySensitive } from "@/lib/clipboard";
import { downloadBlob } from "@/lib/download";
import { useAudited } from "@/lib/data/hooks";
import { actions } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { buildDossier, ROUTE_LABEL, type Route } from "@/lib/dossier";
import { caseFigures } from "@/lib/recovery";
import { brokerFeesSaved, splitShare } from "@/lib/subs";
import type { Invoice, RecoveryRecord } from "@/lib/types";

export function BrokerFees() {
  const { state } = useAudited();
  const rows = brokerFeesSaved(state.recovery);
  if (!rows.length) return null;
  return <section aria-label="Broker fees saved" className="rounded-xl bg-card p-4 text-sm"><h2 className="font-semibold">Broker fees saved</h2>{rows.map((r) => <p key={r.currency} className="num mt-1">You kept all {formatMoney(r.kept, r.currency)}. A negotiator taking 30–50% would have kept {formatMoney(r.low, r.currency)} to {formatMoney(r.high, r.currency)}.</p>)}</section>;
}

export function DossierBuilder({ r }: { r: RecoveryRecord }) {
  const { state, audits } = useAudited();
  const [route, setRoute] = useState<Route>("ombudsman");
  const [msg, setMsg] = useState("");
  if (caseFigures(r).outstanding.lte(0)) return null;
  const text = buildDossier(r, state, audits, route, today());
  return (
    <Disclosure title="Escalation dossier" subtitle="Chargeback, SEPA reversal or ombudsman">
      <select aria-label="Escalation route" className={fieldClass} value={route} onChange={(e) => setRoute(e.target.value as Route)}>{Object.entries(ROUTE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <textarea readOnly aria-label="Dossier" className={`${fieldClass} mt-2 h-48 py-2`} value={text} />
      <div className="mt-2 flex gap-2"><Button size="sm" onClick={async () => { try { await copySensitive(text); setMsg("Copied."); } catch { setMsg("Select and copy."); } }}>Copy</Button><Button size="sm" onClick={() => downloadBlob(text, "overbill-dossier.txt", "text/plain")}>Download</Button><span role="status" className="text-xs text-muted-foreground">{msg}</span></div>
    </Disclosure>
  );
}

export function ShareSplit({ inv }: { inv: Invoice }) {
  const { state } = useAudited();
  const pct = state.shares?.[inv.id] ?? 0;
  const s = splitShare(inv.total, pct);
  const back = state.recovery.filter((r) => r.invoiceId === inv.id && r.currency === inv.currency).map((r) => caseFigures(r).resolved).filter((v) => v.gt(0));
  const refund = back.length ? splitShare(back.reduce((a, v) => a.plus(v)).toFixed(2), pct) : null;
  return (
    <Disclosure className="mt-4" title="Personal or shared" subtitle={pct ? `${pct}% shared` : "All yours"}>
      <label className="flex items-center gap-3 text-sm">Shared with others (%)<input type="number" min={0} max={100} className={`${fieldClass} w-24`} value={pct || ""} onChange={(e) => actions.setShare(inv.id, Number(e.target.value) || 0)} /></label>
      <p className="num mt-2 text-sm">Yours {formatMoney(s.personal, inv.currency)}, shared {formatMoney(s.shared, inv.currency)}{refund && `. Refunds: yours ${formatMoney(refund.personal, inv.currency)}, shared ${formatMoney(refund.shared, inv.currency)}`}</p>
    </Disclosure>
  );
}
