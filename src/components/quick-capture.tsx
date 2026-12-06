"use client";
import Link from "next/link";
import { useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { actions, useAppState } from "@/lib/data/store";
import { localISODate } from "@/lib/parse-guards";
import { buildDraft, draftCurrency, parseCapture } from "@/lib/quick-capture";
import { Button, Card, fieldClass } from "@/components/ui";

export function QuickCapture() {
  const state = useAppState();
  const [text, setText] = useState("");
  const [saved, setSaved] = useState<{ id: string; label: string } | null>(null);
  const c = text.trim() ? parseCapture(text) : null;
  const ok = c && !("error" in c) ? c : null;
  const currency = ok ? draftCurrency(ok, state.vendors, state.settings.currency) : state.settings.currency;
  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!ok) return;
    const d = buildDraft(ok, state.vendors, state.settings.currency, localISODate(), state.settings.defaults.paymentTermsDays);
    actions.addInvoices([d.invoice], d.newVendor ? [d.newVendor] : []);
    if (d.dispute) actions.addRecovery(d.dispute);
    setSaved({ id: d.invoice.id, label: `${d.invoice.vendorName} saved${d.dispute ? " with a draft dispute" : ""}.` });
    setText("");
  }
  return (
    <Card className="mb-4 p-4">
      <form onSubmit={save} className="flex flex-wrap items-end gap-2">
        <label className="grid min-w-0 flex-1 basis-64 gap-1 text-sm font-medium">Quick capture<input className={fieldClass} value={text} maxLength={300} placeholder="Vendor 64.90 expected 49.99 duplicate" onChange={(e) => { setText(e.target.value); setSaved(null); }} /></label>
        <Button type="submit" disabled={!ok}>Save draft</Button>
      </form>
      <p role="status" className="mt-2 text-xs text-muted-foreground">
        {ok ? <>{ok.vendor} · billed {formatMoney(ok.billed, currency)}{ok.expected ? ` · expected ${formatMoney(ok.expected, currency)}` : ""}{ok.reason ? ` · ${ok.reason}` : ""} · {Number(ok.atStake) > 0 ? `dispute ${formatMoney(ok.atStake, currency)}` : "bill only, no dispute"}</>
          : c && "error" in c ? c.error : saved ? <>{saved.label} <Link className="text-primary underline" href={`/invoices/${saved.id}`}>Open bill</Link></> : "Type one line. It is read on this device."}
      </p>
    </Card>
  );
}
