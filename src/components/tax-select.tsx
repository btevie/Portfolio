"use client";
import { actions, useAppState } from "@/lib/data/store";
import { effectiveTax, isTaxCategory, TAX_CATEGORIES, taxLabel } from "@/lib/tax-categories";
import type { Invoice, InvoiceLineItem } from "@/lib/types";

export function LineTaxSelect({ inv, line }: { inv: Invoice; line: InvoiceLineItem }) {
  const vendor = useAppState().vendors.find((v) => v.id === inv.vendorId);
  const inherited = effectiveTax(inv, undefined, vendor);
  return (
    <select aria-label={`Tax category for ${line.description}`} value={line.taxCategory ?? ""} onChange={(e) => actions.setLineTax(inv.id, line.id, isTaxCategory(e.target.value) ? e.target.value : undefined)}
      className="mt-1 block min-h-9 max-w-full cursor-pointer rounded-md border-0 bg-transparent text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <option value="">{inherited ? `${taxLabel(inherited)} (default)` : "Tax category"}</option>
      {TAX_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
    </select>
  );
}
