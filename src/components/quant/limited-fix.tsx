"use client";
import { useState } from "react";
import { D, isValidDecimal } from "@/lib/audit/money";
import { actions, useAppState } from "@/lib/data/store";
import type { Invoice } from "@/lib/types";
import { Button, fieldClass } from "@/components/ui";

/** Set what you agreed with this vendor right where the contract-rate check says it has nothing to compare. */
export function RateCapInput({ inv }: { inv: Invoice }) {
  const vendor = useAppState().vendors.find((v) => v.id === inv.vendorId);
  const [amount, setAmount] = useState("");
  const [cap, setCap] = useState("");
  const [error, setError] = useState("");
  if (!vendor) return null;
  function save(e: React.FormEvent) {
    e.preventDefault();
    const a = amount.trim().replace(",", "."), c = cap.trim().replace(",", ".");
    if (!a && !c) return setError("Enter an expected total or a price cap.");
    if (a && (!isValidDecimal(a) || D(a).lte(0))) return setError("Enter a positive amount, e.g. 120.00");
    if (c && !/^\d{1,3}(\.\d{1,2})?$/.test(c)) return setError("The price cap is a percentage such as 5 or 7.5.");
    actions.updateVendor(vendor!.id, { ...(a ? { expectedAmount: D(a).toFixed(2), expectedCurrency: inv.currency } : {}), ...(c ? { contract: { ...vendor!.contract, upliftCapPct: c } } : {}) });
    setError("");
  }
  const field = (label: string, value: string, set: (v: string) => void) => <label className="w-36 text-xs text-muted-foreground">{label}<input inputMode="decimal" className={fieldClass} value={value} onChange={(e) => set(e.target.value)} /></label>;
  return (
    <form onSubmit={save} className="mt-2 flex flex-wrap items-end gap-2">
      {field(`Expected total (${inv.currency})`, amount, setAmount)}
      {field("Max price rise (%)", cap, setCap)}
      <Button type="submit" className="min-h-11">Save cap</Button>
      {error && <span role="alert" className="w-full text-xs text-bad">{error}</span>}
    </form>
  );
}
