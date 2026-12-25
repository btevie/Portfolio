"use client";
import { cascadeOvercharge } from "@/lib/audit/quant/cascade";
import { findingNamesLine } from "@/lib/audit/engine";
import { formatMoney } from "@/lib/audit/money";
import { actions } from "@/lib/data/store";
import { Button, Card, SectionHeader } from "@/components/ui";
import type { AuditFinding, Invoice, InvoiceLineItem } from "@/lib/types";

const CHOICES = [["pay", "Pay"], ["hold", "Hold"], ["dispute", "Dispute"]] as const;

export function LineActions({ inv, findings }: { inv: Invoice; findings: AuditFinding[] }) {
  function choose(line: InvoiceLineItem, action: NonNullable<InvoiceLineItem["action"]>) {
    actions.setLineAction(inv.id, line.id, line.action === action ? undefined : action);
    if (action !== "dispute" || line.action === "dispute") return;
    // A flagged line disputes the finding's amount; an unflagged one disputes the line with its fees and tax.
    const f = findings.find((x) => findingNamesLine(x.id, line.id) && Number(x.amountAtRisk) > 0);
    const amount = f?.amountAtRisk ?? cascadeOvercharge(inv, line.total, line.taxRate).total;
    if (Number(amount) > 0) actions.addRecovery({ vendorId: inv.vendorId, vendorName: inv.vendorName, invoiceId: inv.id, findingId: f?.id ?? `${inv.id}:line:${line.id}`, title: f?.title ?? `Disputed line: ${line.description}`, amount, currency: inv.currency, notes: "" });
  }
  return (
    <Card className="mb-4">
      <div className="[&>div]:justify-center">
        <SectionHeader title="Decide per line" description="Dispute opens a case. Removing the mark keeps the case." />
      </div>
      <ul className="divide-y divide-line">
        {inv.lineItems.slice(0, 60).map((l) => (
          <li key={l.id} className="flex flex-col items-center gap-2 px-5 py-3 text-center text-sm">
            <span className="max-w-full break-words">{l.description} · <span className="tabular-nums font-medium">{formatMoney(l.total, inv.currency)}</span></span>
            <span role="group" aria-label={`Decision for ${l.description}`} className="flex gap-1">
              {CHOICES.map(([id, label]) => <Button key={id} size="sm" variant={l.action === id ? "primary" : "secondary"} aria-pressed={l.action === id} onClick={() => choose(l, id)}>{label}</Button>)}
            </span>
          </li>
        ))}
      </ul>
      {inv.lineItems.length > 60 && <p className="px-5 py-3 text-center text-xs text-muted-foreground">First 60 lines shown.</p>}
    </Card>
  );
}
