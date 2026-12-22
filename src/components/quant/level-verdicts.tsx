"use client";
import { useMemo } from "react";
import { formatMoney } from "@/lib/audit/money";
import { useAppState } from "@/lib/data/store";
import { isVerified } from "@/lib/audit/verified";
import { fmtDate } from "@/lib/format";
import { centsToString } from "@/lib/quant/extreme/core";
import { Card } from "@/components/ui";
import type { Invoice } from "@/lib/types";
import { auditLevels, verdicts } from "@/quant/levels";

export function useLevelAudit(inv: Invoice) {
  const { invoices, vendors } = useAppState();
  return useMemo(() => auditLevels(inv, invoices.filter((i) => i.id === inv.id || isVerified(i)), new Set(vendors.filter((v) => v.billing === "variable").map((v) => v.id))), [inv, invoices, vendors]);
}

/** Plain-English verdicts only; the figures behind them are in the Technical Proof drawer. Nothing shows when there is nothing to say. */
export function LevelVerdicts({ inv }: { inv: Invoice }) {
  const list = verdicts(useLevelAudit(inv), (c) => formatMoney(centsToString(c), inv.currency), fmtDate);
  if (!list.length) return null;
  return (
    <Card className="mb-4 p-4" data-testid="level-verdicts">
      <h3 className="text-sm font-semibold">Over time</h3>
      <ul className="mt-2 space-y-2 text-sm">{list.map((v) => <li key={v.id} className="num">{v.text}</li>)}</ul>
      <p className="mt-2 text-xs text-muted-foreground">Prompts to look closer, not proof of an error.</p>
    </Card>
  );
}
