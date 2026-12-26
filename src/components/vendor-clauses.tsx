"use client";
import Link from "next/link";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button, Disclosure, fieldClass } from "@/components/ui";
import { windowLabel } from "@/lib/audit/clauses";
import { D, formatMoney, isValidDecimal } from "@/lib/audit/money";
import { actions, useAppState } from "@/lib/data/store";
import { amountOrRaw } from "@/lib/parse-guards";
import type { FeeRule, Vendor } from "@/lib/types";
import { billingProfiles } from "@/lib/vendor-profile";

const EMPTY = { match: "", allowed: true, maxAmount: "", validFrom: "", validTo: "" };

export function FeeRules({ vendor, currency }: { vendor: Vendor; currency: string }) {
  const rules = vendor.contract?.feeRules ?? [];
  const [f, setF] = useState(EMPTY);
  const [error, setError] = useState("");
  const save = (next: FeeRule[]) => actions.updateVendor(vendor.id, { contract: { ...vendor.contract, feeRules: next } });
  function add(e: React.FormEvent) {
    e.preventDefault();
    const max = f.allowed && f.maxAmount.trim() ? amountOrRaw(f.maxAmount) : "";
    if (!f.match.trim() || (max && (!isValidDecimal(max) || D(max).lt(0)))) return setError("Enter a word from the fee line and, if there is a limit, a valid amount.");
    if (f.validFrom && f.validTo && f.validTo < f.validFrom) return setError("The end date is before the start date.");
    save([...rules, { id: crypto.randomUUID(), match: f.match.trim().slice(0, 120), currency, allowed: f.allowed, ...(max ? { maxAmount: D(max).toFixed(2) } : {}), ...(f.validFrom ? { validFrom: f.validFrom } : {}), ...(f.validTo ? { validTo: f.validTo } : {}) }]);
    setF(EMPTY); setError("");
  }
  return (
    <Disclosure title="Fee rules" subtitle={rules.length ? `${rules.length} recorded` : "None recorded"}>
      <ul className="divide-y divide-line">{rules.map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm"><span>“{r.match}”: {r.allowed ? (r.maxAmount ? `up to ${formatMoney(r.maxAmount, r.currency)}` : "allowed") : "not allowed"}<span className="num block text-xs text-muted-foreground">{windowLabel(r)}</span></span>
          <button type="button" aria-label={`Remove fee rule ${r.match}`} onClick={() => save(rules.filter((x) => x.id !== r.id))} className="cursor-pointer rounded-md p-1.5 text-muted-foreground hover:bg-canvas hover:text-bad"><Trash2 className="size-4" /></button></li>
      ))}</ul>
      <form onSubmit={add} className="space-y-2 px-5 py-4 text-xs">
        <input maxLength={120} aria-label="Fee keyword" placeholder="Fee keyword (e.g. admin)" className={fieldClass} value={f.match} onChange={(e) => setF({ ...f, match: e.target.value })} />
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={f.allowed} onChange={(e) => setF({ ...f, allowed: e.target.checked })} />This fee is allowed</label>
        {f.allowed && <input aria-label="Most the fee may be" inputMode="decimal" placeholder={`Limit in ${currency} (optional)`} className={fieldClass} value={f.maxAmount} onChange={(e) => setF({ ...f, maxAmount: e.target.value })} />}
        <div className="flex flex-wrap gap-3">{(["validFrom", "validTo"] as const).map((k) => <label key={k}>{k === "validFrom" ? "Valid from (optional)" : "Valid to (optional)"}<input type="date" className={fieldClass} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}</div>
        <Button type="submit" variant="secondary" size="sm">Add fee rule</Button>
        {error && <p role="alert" className="text-bad">{error}</p>}
      </form>
    </Disclosure>
  );
}

export function BillingProfileCard({ vendor }: { vendor: Vendor }) {
  const state = useAppState();
  const profiles = billingProfiles(vendor, state.invoices).filter((p) => p.bills >= 2);
  if (!profiles.length) return null;
  const numbers = new Map(state.invoices.map((i) => [i.id, i.number]));
  const total = profiles.reduce((n, p) => n + p.items.length, 0);
  return (
    <Disclosure className="mb-4" title="Billing pattern" subtitle={total ? `${total} change${total === 1 ? "" : "s"} to check` : "No changes found"}>
      {profiles.map((p) => (
        <div key={p.currency} className="px-5 py-3 text-sm">
          <p className="text-xs text-muted-foreground">{p.currency}, {p.bills} bills{p.cadenceDays ? `, about every ${p.cadenceDays} days` : ""}{p.termsDays !== null ? `, ${p.termsDays} days to pay` : ""}</p>
          <ul className="mt-1 divide-y divide-line">{p.items.map((x) => (
            <li key={x.id} className="py-2">{x.text}<span className="block text-xs">{x.invoiceIds.map((id) => <Link key={id} href={`/invoices/${id}`} className="mr-3 inline-block py-1 underline underline-offset-2">{numbers.get(id)}</Link>)}</span></li>
          ))}</ul>
        </div>
      ))}
    </Disclosure>
  );
}
