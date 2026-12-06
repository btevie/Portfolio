"use client";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { parseISO } from "@/lib/audit/normalize";
import { actions, useAppState } from "@/lib/data/store";
import { isSimulated } from "@/lib/evidence";
import { CONVENTION_LABEL, parseStatement, type SignConvention } from "@/lib/payments/match";
import { presetFor, rememberConvention, rememberedConvention } from "@/lib/payments/presets";
import { parsePriceLines, reconcile } from "@/lib/three-way";
import { CURRENCIES } from "@/lib/currencies";
import type { Currency, QuoteTerms, Vendor } from "@/lib/types";
import { Button, Disclosure, fieldClass } from "@/components/ui";

export function ReconcilePanel({ vendor }: { vendor: Vendor }) {
  const state = useAppState();
  const q = vendor.contract?.quote;
  const bills = state.invoices.filter((i) => i.vendorId === vendor.id && !isSimulated(i));
  const [ref, setRef] = useState(q?.ref ?? "");
  const [currency, setCurrency] = useState<Currency>(q?.currency ?? bills[bills.length - 1]?.currency ?? state.settings.currency);
  const [prices, setPrices] = useState(q?.prices.map((p) => [p.match, p.unitPrice, p.maxQuantity].filter(Boolean).join(", ")).join("\n") ?? "");
  const [cycle, setCycle] = useState<string>(q?.cycle ?? "");
  const [pct, setPct] = useState(q?.discountPct ?? "");
  const [ends, setEnds] = useState(q?.discountEnds ?? "");
  const [msg, setMsg] = useState("");
  const [file, setFile] = useState("");
  const [convention, setConvention] = useState<SignConvention | undefined>();
  const parsed = useMemo(() => (file ? parseStatement(file, { convention, columns: presetFor(file)?.columns }) : null), [file, convention]);
  const rows = reconcile(bills, q, parsed?.txs ?? []).reverse();

  function save(e: React.FormEvent) {
    e.preventDefault();
    const p = parsePriceLines(prices);
    if (p.error) return setMsg(p.error);
    const discount = pct.trim().replace(",", ".");
    if (discount && !(/^\d{1,3}(\.\d{1,2})?$/.test(discount) && Number(discount) <= 100)) return setMsg("The discount is a percentage up to 100.");
    if (ends && parseISO(ends) === null) return setMsg("Enter the discount end as a real date.");
    if (discount && !p.prices.length) return setMsg("A discount applies to agreed prices. Add at least one price line, or clear the discount.");
    const empty = !p.prices.length && !cycle && !discount;
    const quote: QuoteTerms = { ref: ref.trim().slice(0, 120), currency, prices: p.prices, ...(cycle ? { cycle: cycle as QuoteTerms["cycle"] } : {}), ...(discount ? { discountPct: discount } : {}), ...(ends ? { discountEnds: ends } : {}) };
    actions.updateVendor(vendor.id, { contract: { ...vendor.contract, quote: empty ? undefined : quote } });
    setMsg(empty ? "Terms cleared." : "Terms saved.");
  }

  const pick = useRef(0);
  async function load(f: File | undefined) {
    const mine = ++pick.current; // a later selection invalidates any read still in flight
    setFile(""); setConvention(undefined);
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) return setMsg("That file is larger than 5 MB.");
    try {
      const text = await f.text();
      if (mine !== pick.current) return;
      setMsg(""); setFile(text); setConvention(rememberedConvention(text));
    } catch {
      if (mine === pick.current) setMsg("That file could not be read. Choose it again or export a fresh copy.");
    }
  }

  return (
    <Disclosure className="mb-4" title="3-way match: contract, bill, bank debit" subtitle={q ? `Terms ${q.ref || "saved"} (${q.currency})` : "Add agreed terms and a bank statement"}>
      <form onSubmit={save} className="grid gap-2 text-sm sm:grid-cols-2">
        <label className="grid gap-1">Contract or quote reference<input className={fieldClass} value={ref} maxLength={120} onChange={(e) => setRef(e.target.value)} /></label>
        <label className="grid gap-1">Quote currency<select className={fieldClass} value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}>{CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        <label className="grid gap-1">Billing cycle<select className={fieldClass} value={cycle} onChange={(e) => setCycle(e.target.value)}><option value="">Not stated</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="annual">Annual</option></select></label>
        <label className="grid gap-1 sm:col-span-2">Agreed prices in {currency}, one per line: keyword, unit price, max quantity<textarea className={`${fieldClass} h-24 py-2 font-mono`} value={prices} maxLength={6000} onChange={(e) => setPrices(e.target.value)} placeholder={"hosting, 49.99\nstorage, 0.02, 1000"} /></label>
        <label className="grid gap-1">Discount %<input inputMode="decimal" className={fieldClass} value={pct} onChange={(e) => setPct(e.target.value)} /></label>
        <label className="grid gap-1">Discount ends<input type="date" className={fieldClass} value={ends} onChange={(e) => setEnds(e.target.value)} /></label>
        <div className="sm:col-span-2"><Button type="submit">Save terms</Button></div>
      </form>
      <label className="mt-3 grid gap-1 text-sm">Bank statement (CSV, read here and not saved)<input type="file" accept=".csv,.txt" className="min-h-11 text-xs" onChange={(e) => void load(e.target.files?.[0])} /></label>
      {parsed?.ambiguous && <div className="mt-2 flex flex-wrap gap-2 text-sm"><span className="w-full">How does this file show payments?</span>{(["negative-out", "positive-out"] as const).map((c) => <Button key={c} size="sm" className="h-auto whitespace-normal py-2" onClick={() => { rememberConvention(file, c); setConvention(c); }}>{CONVENTION_LABEL[c]}</Button>)}</div>}
      {parsed?.error && <p role="alert" className="mt-2 text-sm text-bad">{parsed.error}</p>}
      {msg && <p role="status" className="mt-2 text-xs">{msg}</p>}
      <ul className="mt-3 divide-y divide-line text-sm">{rows.slice(0, 24).map((r) => {
        const m = (v: string) => formatMoney(v, r.invoice.currency);
        return (
          <li key={r.invoice.id} className="py-2">
            <p><Link className="font-medium underline" href={`/invoices/${r.invoice.id}`}>{r.invoice.number}</Link> <span className="num">{m(r.invoice.total)}</span></p>
            <p className="num text-xs">Contract → bill: {!q || r.note ? r.note ?? "no terms yet" : Number(r.contractGap) > 0 ? `${m(r.contractGap)} over` : r.gaps.length ? "terms not met (see below)" : "no gap found"}</p>
            {r.gaps.map((g, n) => <p key={n} className="text-xs text-warn">{g.text}{Number(g.amount) > 0 ? ` (${m(g.amount)})` : ""}</p>)}
            <p className="num text-xs">Bill → debit: {!parsed?.txs.length ? "no statement loaded" : !r.debit ? "no matching debit found" : Number(r.debitGap) === 0 ? `matches (${r.debit.date})` : `${m(r.debit.amount)} on ${r.debit.date}, ${m(r.debitGap!.replace("-", ""))} ${r.debitGap!.startsWith("-") ? "less" : "more"} than billed`}</p>
          </li>
        );
      })}</ul>
      <p className="mt-2 text-xs text-muted-foreground">Debits are paired by vendor name, date and amount. Check each pairing yourself.</p>
    </Disclosure>
  );
}
