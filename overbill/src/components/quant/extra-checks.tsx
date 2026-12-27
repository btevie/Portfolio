"use client";
import { useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { parseISO } from "@/lib/audit/normalize";
import { copySensitive } from "@/lib/clipboard";
import { useAudited } from "@/lib/data/hooks";
import { isSimulated } from "@/lib/evidence";
import { actions } from "@/lib/data/store";
import { CONVENTION_LABEL, parseStatement, type SignConvention } from "@/lib/payments/match";
import { presetFor, rememberConvention, rememberedConvention } from "@/lib/payments/presets";
import { disputeFacts } from "@/lib/quant/brief";
import { medicalVatLines, threeWay, translatedDuplicates } from "@/lib/quant/checks";
import { seasonalExpectation } from "@/lib/quant/season";
import { checkTariffs, parseTiers } from "@/lib/quant/tariff";
import type { Invoice } from "@/lib/types";
import { Button, fieldClass } from "@/components/ui";

/** `show="warnings"` is what was found and stays in view; `show="tools"` is what the person can run or set up. */
export function ExtraChecks({ inv, show }: { inv: Invoice; show: "warnings" | "tools" }) {
  const { state, audits } = useAudited();
  const vendor = state.vendors.find((v) => v.id === inv.vendorId);
  const tariffs = vendor?.contract?.tariffs ?? [];
  const [form, setForm] = useState({ match: "", included: "", tiers: "", promoPrice: "", promoEnds: "" });
  const [msg, setMsg] = useState("");
  const [bankMsg, setBankMsg] = useState("");
  const [bank, setBank] = useState<ReturnType<typeof threeWay> | "none">("none");
  const real = state.invoices.filter((i) => !i.isCredit && !isSimulated(i));
  const m = (v: string) => formatMoney(v, inv.currency);
  const dups = translatedDuplicates(inv), vat = medicalVatLines(inv), rows = checkTariffs(inv, tariffs);
  const season = seasonalExpectation(real.filter((i) => i.vendorId === inv.vendorId && i.currency === inv.currency).map((i) => ({ date: i.date, total: Number(i.total) })), inv.date);
  const facts = disputeFacts(inv, real, Object.fromEntries(Object.entries(audits).map(([id, a]) => [id, a.findings])));

  function addTariff(e: React.FormEvent) {
    e.preventDefault();
    const tiers = parseTiers(form.tiers), num = /^\d{1,9}(\.\d{1,6})?$/;
    if (!vendor) return;
    if (!form.match.trim() || !tiers) return setMsg('Enter a line keyword and tiers like "100:0.20, :0.15" (the last tier has no limit).');
    if ((form.included && !num.test(form.included)) || (form.promoPrice && !num.test(form.promoPrice))) return setMsg("Included units and promo price are plain numbers.");
    if (!!form.promoPrice !== !!form.promoEnds || (form.promoEnds && parseISO(form.promoEnds) === null)) return setMsg("A promo needs both a price and an end date.");
    const next = { match: form.match.trim().slice(0, 120), currency: inv.currency, tiers, ...(form.included ? { included: form.included } : {}), ...(form.promoPrice ? { promoPrice: form.promoPrice, promoEnds: form.promoEnds } : {}) };
    actions.updateVendor(vendor.id, { contract: { ...vendor.contract, tariffs: [...tariffs, next].slice(-20) } });
    setForm({ match: "", included: "", tiers: "", promoPrice: "", promoEnds: "" }); setMsg("Tariff saved.");
  }

  const [unsigned, setUnsigned] = useState<string | null>(null); // a statement waiting for the person to say which sign means "paid out"
  const [signed, setSigned] = useState<{ text: string; as: SignConvention } | null>(null);
  function readBank(text: string, convention = rememberedConvention(text)) {
    const st = parseStatement(text, { convention, columns: presetFor(text)?.columns });
    setUnsigned(st.ambiguous ? text : null);
    setSigned(st.convention && st.convention !== "split-columns" ? { text, as: st.convention } : null);
    setBank(st.ambiguous || st.error ? "none" : threeWay(inv, state.medicalBills?.[inv.id], st.txs));
    setBankMsg(st.error ?? "");
  }
  async function onBank(f: File | undefined) {
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) return setBankMsg("That file is too large (5 MB max).");
    readBank(await f.text());
  }
  const choose = (text: string, c: SignConvention) => { rememberConvention(text, c); readBank(text, c); };

  const field = (key: keyof typeof form, label: string) => <label className="block text-xs text-muted-foreground">{label}<input className={`${fieldClass} mt-1.5`} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>;

  if (show === "warnings") {
    if (!dups.length && !vat.length && !rows.length) return null;
    return (
      <div className="space-y-3 text-sm">
      {dups.length > 0 && <section><h3 className="font-semibold">Possible translated duplicates</h3>{dups.map((d) => <p key={d.first + d.second}>&ldquo;{d.first}&rdquo; and &ldquo;{d.second}&rdquo; read alike and cost the same per unit ({m(d.amount)}). Ask whether both were provided.</p>)}</section>}
      {vat.length > 0 && <section><h3 className="font-semibold">VAT on a medical bill</h3><p>{vat.length} line{vat.length === 1 ? " carries" : "s carry"} VAT. Care by registered providers is usually exempt; cosmetic work and goods are not. Ask which applies.</p></section>}
        {rows.length > 0 && <section><h3 className="font-semibold">Price list check (before tax)</h3>{rows.map((r) => <p key={r.description}>{r.description}: billed {m(r.billed)}, tariff says {m(r.expected)} ({formatMoney(r.difference, inv.currency, { signed: true })}).</p>)}</section>}
      </div>
    );
  }
  return (
    <div className="space-y-5 text-sm">
      {season && <section><h3 className="font-semibold">Seasonal baseline</h3><p>About {m(season.expected.toFixed(2))} expected for this month, from {season.months} months of bills. This bill is {m(inv.total)}.</p></section>}
      {facts.length > 0 && <section><h3 className="font-semibold">Facts for a dispute</h3><ul className="list-disc pl-5">{facts.map((f) => <li key={f}>{f}</li>)}</ul><Button className="mt-2" onClick={() => void copySensitive(facts.join("\n"))}>Copy facts</Button></section>}
      {inv.medical && <section><h3 className="font-semibold">Bill, statement and bank</h3><p className="text-xs text-muted-foreground">Enter what your insurer says you owe in Medical &amp; notes, then choose a bank CSV. It stays on this device.</p>
        <input type="file" accept=".csv,text/csv" aria-label="Bank CSV for three-way check" onChange={(e) => { void onBank(e.target.files?.[0]); e.target.value = ""; }} />
        {bankMsg && <p role="status" className="mt-1 text-xs">{bankMsg}</p>}
        {unsigned && <div role="group" aria-label="Choose how amounts are signed" className="mt-2"><p>This file doesn’t say whether an amount is money out or money in. Which are your payments?</p><div className="mt-1 flex flex-wrap gap-2">{(["negative-out", "positive-out"] as const).map((c) => <Button key={c} className="h-auto min-h-11 whitespace-normal py-2 text-left" onClick={() => choose(unsigned, c)}>{CONVENTION_LABEL[c]}</Button>)}</div></div>}
        {signed && <p className="mt-1 text-xs">Reading amounts as: {CONVENTION_LABEL[signed.as]}. <button type="button" className="min-h-11 cursor-pointer font-semibold text-primary underline" onClick={() => choose(signed.text, signed.as === "negative-out" ? "positive-out" : "negative-out")}>That’s wrong, switch</button></p>}
        {bank !== "none" && <p role="status">{bank ? `Debits quoting this bill total ${m(bank.paid)}, but your statement figure is ${m(bank.owed)}: ${m(bank.excess)} more.` : "No excess found. This needs your statement figure and a debit naming the vendor and invoice number."}</p>}</section>}
      <details className="border-t border-line">
        <summary className="flex min-h-12 cursor-pointer items-center font-semibold">Check against a price list</summary>
        <p className="text-xs text-muted-foreground">For prices per unit that you agreed with this vendor, before tax.</p>
        {tariffs.map((t, n) => <p key={n} className="text-xs text-muted-foreground">Rule: lines containing &ldquo;{t.match}&rdquo; <button type="button" className="cursor-pointer text-primary underline" onClick={() => vendor && actions.updateVendor(vendor.id, { contract: { ...vendor.contract, tariffs: tariffs.filter((_, k) => k !== n) } })}>Remove</button></p>)}
        <form onSubmit={addTariff} className="mt-3 grid gap-3 sm:grid-cols-2">{field("match", "Line contains")}{field("tiers", "Tiers (upTo:price, :price)")}{field("included", "Included units")}{field("promoPrice", "Promo unit price")}{field("promoEnds", "Promo ends (YYYY-MM-DD)")}<Button type="submit" className="self-end">Add tariff</Button></form>
        {msg && <p role="status" className="mt-1 text-xs">{msg}</p>}
      </details>
    </div>
  );
}
