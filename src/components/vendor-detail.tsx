"use client";
import { isVerified } from "@/lib/audit/verified";
import { NicheTermsCard } from "@/components/niche/niche-terms-card";
import { isSimulated } from "@/lib/evidence";
import { VendorDiagnostics } from "@/components/vendor-diagnostics";
import { VendorEcon } from "@/components/econ/vendor-econ";
import { VendorQuant } from "@/components/quant/vendor-quant";
import { QuantLab } from "@/components/quant/quant-lab";
import { StarButton } from "@/components/pins";
import { ChargeMixCard } from "@/components/odds/charge-mix-card";
import { billSeries } from "@/lib/series";
import { parseContractText } from "@/lib/audit/contract-parser";
import { VendorLeverage } from "@/components/leverage-panel";
import { logMilestone } from "@/lib/leverage-store";
import { PayeeGuard } from "@/components/ap/payee-guard";
import { VendorAliases, VendorScorecard } from "@/components/vendor-extras";
import { VendorMemoryCard } from "@/components/vendor-memory";
import { VendorContact } from "@/components/vendor-contact";
import { BillingProfileCard, FeeRules } from "@/components/vendor-clauses";
import { OverTime, PriceHistoryBills } from "@/components/over-time";
// Charts pull in recharts; load them only on screens that draw one.
import { VendorInsights } from "@/components/analytics-panels";
import { SpendDecomposition } from "@/components/quant/deep-analysis";
import { buildNegotiationPlaybook } from "@/lib/negotiation-intel";
import { VendorRules } from "@/components/quant/quant-controls";
import { SelectMenu } from "@/components/ui/select-menu";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Plus, Store, Trash2 } from "lucide-react";
import { D, formatMoney, isValidDecimal } from "@/lib/audit/money";
import { amountOrRaw, localISODate } from "@/lib/parse-guards";
import { useVendorStats } from "@/lib/data/hooks";
import { detectRecurring, isOpen } from "@/lib/data/selectors";
import { actions, useAppState } from "@/lib/data/store";
import { fmtDate } from "@/lib/format";
import { parseISO } from "@/lib/audit/normalize";
import type { Vendor, VendorCategory } from "@/lib/types";
import { cn } from "@/lib/cn";
import { Button, Card, ClassBadge, Disclosure, EmptyState, Field, fieldClass, LinkButton, MotionRow, PageHeader, Pill, SectionHeader, Toggle } from "@/components/ui";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LineChart, sampleHistory } from "@/components/charts";
import { vendorCategory } from "@/lib/vendor-category";
import { statusTone } from "@/components/vendor-list";
import { findingHref, vendorAddress, vendorFromAddress, vendorHref } from "@/lib/private-ref";

const CATEGORIES: VendorCategory[] = ["Medical", "Infrastructure", "Cloud usage", "Telecom", "Workspace", "Software", "Professional services", "Other"];

export function VendorDetail({ id: address }: { id: string }) {
  const { state, audits, stats } = useVendorStats();
  const id = vendorFromAddress(address, state.vendors);
  const s = stats.find((x) => x.vendor.id === id);
  useEffect(() => { if (id && vendorAddress(id) !== address) window.history.replaceState(null, "", vendorHref(id) + window.location.search + window.location.hash); }, [id, address]);
  const [expected, setExpected] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [sample, setSample] = useState(false);
  const [rate, setRate] = useState({ match: "", unitPrice: "", unit: "hour", validFrom: "", validTo: "", promo: false });
  const [rateErr, setRateErr] = useState("");
  const recurring = useMemo(() => (s ? detectRecurring(s.unique) : null), [s]);

  if (!s) return <Card><EmptyState icon={Store} title="Vendor not found" action={<LinkButton href="/vendors">Back to vendors</LinkButton>}>It may have been removed when demo data was reset.</EmptyState></Card>;
  const { vendor } = s;
  const cur = s.latest?.currency ?? state.settings.currency;
  const expectedCur = vendor.expectedCurrency ?? cur;
  const m = (v: string | number) => formatMoney(v, cur);
  const rates = state.contractRates.filter((r) => r.vendorId === vendor.id);
  const expectedValue = expected ?? vendor.expectedAmount ?? "";
  const points = s.unique.map((i) => ({ label: new Date(i.date + "T00:00:00Z").toLocaleString("en", { month: "short", timeZone: "UTC" }), value: Number(i.total), date: fmtDate(i.date), flagged: !!audits[i.id]?.findings.some((f) => isOpen(state, f, audits)) }));
  const avg = s.unique.length ? s.unique.reduce((a, i) => a + Number(i.total), 0) / s.unique.length : null;

  function saveExpected() {
    const v = amountOrRaw(expectedValue);
    if (v && (!isValidDecimal(v) || D(v).lte(0))) { setSaved("Enter a positive amount, e.g. 120.00"); return; }
    actions.updateVendor(vendor.id, { expectedAmount: v ? D(v).toFixed(2) : undefined, expectedCurrency: v ? expectedCur : undefined });
    setExpected(null); setSaved(v ? "Expected amount saved." : "Expected amount cleared.");
  }

  function addRate(e: React.FormEvent) {
    e.preventDefault();
    const unitPrice = amountOrRaw(rate.unitPrice);
    if (!rate.match.trim() || !isValidDecimal(unitPrice) || D(unitPrice).lte(0)) { setRateErr("Enter a keyword from the line description and a positive unit price."); return; }
    if (rate.validFrom && rate.validTo && rate.validTo < rate.validFrom) { setRateErr("The end date is before the start date."); return; }
    actions.addContractRate({ vendorId: vendor.id, match: rate.match.trim(), unitPrice: D(unitPrice).toFixed(2), unit: rate.unit.trim() || "unit", currency: cur, ...(rate.validFrom ? { validFrom: rate.validFrom } : {}), ...(rate.validTo ? { validTo: rate.validTo } : {}), ...(rate.promo ? { promo: true } : {}) });
    setRate({ match: "", unitPrice: "", unit: "hour", validFrom: "", validTo: "", promo: false }); setRateErr("");
  }

  return (
    <>
      <p className="mb-1 text-sm"><Link href="/vendors" className="-ml-2 inline-flex min-h-11 items-center rounded-md px-2 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">← Vendors</Link></p>
      <PageHeader title={vendor.name} description={`${vendorCategory(vendor, s.invoices)}, ${vendor.billing === "variable" ? "Usage-based billing, wider tolerances apply" : recurring ? "Fixed recurring billing" : "No recurring pattern yet"}`} actions={<><StarButton type="vendor" id={vendor.id} name={vendor.name} /><Pill tone={statusTone(s.status)}>{s.status}</Pill></>} />

      <Tabs defaultValue="overview" className="gap-5">
      <TabsList variant="line" className="group-data-horizontal/tabs:h-11"><TabsTrigger value="overview">Overview &amp; bills</TabsTrigger><TabsTrigger value="rules">Rules &amp; settings</TabsTrigger></TabsList>
      <TabsContent value="overview" keepMounted>
      <VendorScorecard vendor={vendor} />
      <VendorMemoryCard vendorId={vendor.id} />
      <div className="mb-4"><VendorContact vendorName={vendor.name} medical={vendorCategory(vendor, s.invoices) === "Medical" || s.invoices.some((i) => i.medical || state.medicalBills?.[i.id])} /></div>
      <BillingProfileCard vendor={vendor} />
      <div className="my-4"><PayeeGuard vendor={vendor} state={state} /></div>
      <ChargeMixCard invoices={s.unique.filter((i) => !isSimulated(i))} />
      <VendorInsights vendor={vendor} />
      <SpendDecomposition vendorId={vendor.id} />
      <VendorEcon vendorName={vendor.name} currency={cur} />
      <Disclosure className="mb-4" title="More diagnostics" subtitle="Quality score, price drift and peers">
        <VendorDiagnostics vendorId={vendor.id} vendorName={vendor.name} currency={cur} />
        <div className="mt-4"><VendorQuant invoices={s.unique.filter((i) => !isSimulated(i) && isVerified(i))} findings={Object.fromEntries(s.unique.map((i) => [i.id, audits[i.id]?.findings ?? []]))} currency={cur} /></div>
      </Disclosure>
      <QuantLab key={`lab-${vendor.id}`} vendor={vendor} currency={cur} invoices={s.unique.filter((i) => !isSimulated(i) && isVerified(i))} />

      <section aria-label="Vendor figures" className="mb-5 grid grid-cols-2 divide-x divide-line overflow-hidden rounded-xl bg-card ring-1 ring-line lg:grid-cols-4">
        {[["Invoices", String(s.invoiceCount)], ["Average charge", s.average ? m(s.average.toFixed(2)) : "—"], ["Latest charge", s.latest ? m(s.latest.total) : "—"], ["Change", s.changePct === null ? "—" : `${s.changePct > 0 ? "+" : ""}${s.changePct}%`]].map(([k, v]) => (
          <div key={k} className={cn("px-4 py-3", (k === "Invoices" || k === "Average charge") && "max-sm:hidden")}><p className="text-xs text-muted-foreground">{k}</p><p className="num mt-0.5 text-xl font-semibold tracking-tight">{v}</p></div>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-6">
          {s.unique.length < 2 && !sample ? (
            <p className="text-sm text-muted-foreground">Add 2+ invoices from this vendor to unlock price trends. <button type="button" onClick={() => setSample(true)} className="min-h-9 cursor-pointer font-medium text-foreground underline underline-offset-2">Preview with sample history</button></p>
          ) : (
          <Card>
            <SectionHeader title="Price history" description="Total per invoice. Shaded band is the normal vendor range; dashed line is the average." />
            <div className="px-5 pt-3 pb-4">
              {s.unique.length < 2 ? <>
                  <div className="mb-3 flex items-center justify-between gap-3"><Pill tone="info">Sample history, not your data</Pill><button type="button" onClick={() => setSample(false)} className="min-h-9 cursor-pointer text-sm font-medium text-primary hover:underline">Hide sample</button></div>
                  <LineChart points={sampleHistory()} average={124} currency={cur} ariaLabel="Sample price history, not real invoices: steady around 120 with one spike in June" />
                </>
                : <LineChart points={points} average={avg} currency={cur} ariaLabel={`${vendor.name} invoice totals: ${points.map((p) => `${p.label} ${p.value}`).join(", ")}`} />}
            </div>
          </Card>
          )}

          <Card>
            <SectionHeader title="Invoice history" />
            <div className="overflow-x-auto"><table className="stack-sm w-full text-sm md:min-w-[520px]">
              <thead className="border-b border-line-strong bg-canvas/60 text-left text-xs tracking-wider text-muted-foreground "><tr><th scope="col" className="px-5 py-2.5 font-medium">Invoice</th><th scope="col" className="px-3 py-2.5 font-medium">Date</th><th scope="col" className="px-3 py-2.5 text-right font-medium">Total</th><th scope="col" className="px-5 py-2.5 font-medium">Result</th></tr></thead>
              <tbody className="divide-y divide-line">{s.invoices.map((i, n) => (
                <MotionRow key={i.id} i={n} className="hover:bg-canvas"><td className="px-5 py-2.5 font-medium"><Link href={`/invoices/${i.id}`} className="-my-3 inline-block py-3 hover:underline">{i.number}</Link></td><td data-label="Date" className="px-3 py-2.5 text-muted-foreground">{fmtDate(i.date)}</td><td data-label="Total" className="num px-3 py-2.5 text-right">{m(i.total)}</td><td data-label="Result" className="px-5 py-2.5"><ClassBadge value={audits[i.id]?.classification ?? "CLEAR"} size="sm" /></td></MotionRow>
              ))}</tbody>
            </table></div>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <Card>
            <SectionHeader title="Recurring charges" />
            <div className="px-5 py-4 text-sm">
              {billSeries(state.invoices.filter((i) => i.vendorId === vendor.id)).map((x) => <p key={x.currency} className="mb-2">Series ({x.currency}): <strong>{x.cadence}</strong>, {x.bills.length} bill{x.bills.length === 1 ? "" : "s"}{x.nextExpected ? `, next around ${fmtDate(x.nextExpected)}` : ""}</p>)}
              {recurring ? <p>Looks like a <strong>monthly</strong> charge of <strong className="num">{m(recurring.monthly.toFixed(2))}</strong>. Next invoice expected around <strong>{fmtDate(recurring.nextExpected)}</strong>.</p>
                : <p className="text-muted-foreground">No regular monthly pattern detected{vendor.billing === "variable" ? " (normal for usage-based billing)" : ""}.</p>}
            </div>
          </Card>

          <Card>
            <SectionHeader title="Detected anomalies" description="Anomalies are not confirmed errors." />
            {s.openFindings.length === 0 ? <p className="px-5 py-4 text-sm text-muted-foreground">Nothing flagged. That is not a guarantee.</p> : (
              <ul className="divide-y divide-line">{s.openFindings.map((f) => (
                <li key={f.id}><Link href={findingHref(f.invoiceId, f.id)} className="block px-5 py-3 hover:bg-canvas"><p className="text-sm font-medium">{f.title}</p><p className="mt-0.5 text-xs text-muted-foreground">{f.actual} vs expected {f.expected}</p></Link></li>
              ))}</ul>
            )}
          </Card>

          {(() => {
            const pb = buildNegotiationPlaybook(vendor, s.invoices, localISODate(), state.recovery);
            if (!pb) return null;
            return (
              <Card>
                <SectionHeader title="Negotiation profile" description={pb.billCount < 2 ? "Not enough history: leverage and billing variance need at least 2 bills." : `Leverage: ${pb.leverageScore}, Billing variance: ${pb.forensicLabel} (${pb.volatilityPct}%)`} />
                <div className="space-y-3 px-5 py-4 text-sm">
                  <div className="grid grid-cols-2 gap-2 rounded-xl bg-canvas p-3 text-xs">
                    <div><span className="text-muted-foreground">Est. annual spend</span><p className="num mt-0.5 font-semibold">{pb.annualizedSpend ?? "Not enough history"}</p><p className="mt-0.5 text-muted-foreground">{pb.annualizedBasis ?? "Needs 2 invoices at least 4 weeks apart."}</p></div>
                    <div><span className="text-muted-foreground">Settled bills</span><p className="num mt-0.5 font-semibold">{pb.settledCount} of {pb.billCount} marked paid</p></div>
                  </div>
                  <ul className="list-disc space-y-1.5 pl-4 text-xs text-muted-foreground">
                    {pb.talkingPoints.map((pt, idx) => <li key={idx}>{pt}</li>)}
                  </ul>
                </div>
              </Card>
            );
          })()}
        </div>
      </div>
      <div className="mt-6"><OverTime vendorId={vendor.id} /><PriceHistoryBills vendorId={vendor.id} /></div>
      </TabsContent>
      <TabsContent value="rules" keepMounted className="max-w-2xl space-y-4">
          <VendorAliases vendor={vendor} />
          <Disclosure title="What you expect to pay" subtitle={vendor.expectedAmount ? formatMoney(vendor.expectedAmount, expectedCur) : "Not set"}>
            <div className="space-y-3 px-5 py-4">
              <Field label={`Expected invoice total (${expectedCur})`} htmlFor="expected" hint={vendor.expectedAmount ? `Currently ${formatMoney(vendor.expectedAmount, expectedCur)}` : "Not set"}>
                <div className="flex gap-2"><input id="expected" inputMode="decimal" className={fieldClass} value={expectedValue} onChange={(e) => { setExpected(e.target.value); setSaved(""); }} placeholder="e.g. 145.20" /><Button onClick={saveExpected}>Save</Button></div>
              </Field>
              <p role="status" className="min-h-4 text-xs text-muted-foreground">{saved}</p>
            </div>
          </Disclosure>

          <Disclosure title="Agreed contract rates" subtitle={rates.length ? `${rates.length} recorded` : "None recorded"}>
            <ul className="divide-y divide-line">{rates.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm"><span>“{r.match}”: <strong className="num">{formatMoney(r.unitPrice, r.currency)}</strong> / {r.unit}{r.promo && " (promo)"}{(r.validFrom || r.validTo) && <span className="num block text-xs text-muted-foreground">{r.validFrom ? `from ${r.validFrom} ` : ""}{r.validTo ? `to ${r.validTo}` : ""}</span>}{r.note && <span className="block text-xs text-muted-foreground">{r.note}</span>}</span>
                <button type="button" aria-label={`Remove rate ${r.match}`} onClick={() => actions.removeContractRate(r.id)} className="cursor-pointer rounded-md p-1.5 text-muted-foreground hover:bg-canvas hover:text-bad"><Trash2 className="size-4" /></button></li>
            ))}</ul>
            {rates.length === 0 && <p className="px-5 pt-4 text-sm text-muted-foreground">No agreed rates recorded for this vendor.</p>}
            <form onSubmit={addRate} className="grid grid-cols-[1fr_90px_80px] gap-2 px-5 py-4">
              <input maxLength={200} aria-label="Line description keyword" placeholder="Keyword (e.g. consulting)" className={fieldClass} value={rate.match} onChange={(e) => setRate({ ...rate, match: e.target.value })} />
              <input aria-label="Agreed unit price" inputMode="decimal" placeholder="Rate" className={fieldClass} value={rate.unitPrice} onChange={(e) => setRate({ ...rate, unitPrice: e.target.value })} />
              <input maxLength={50} aria-label="Unit" placeholder="Unit" className={fieldClass} value={rate.unit} onChange={(e) => setRate({ ...rate, unit: e.target.value })} />
              <div className="col-span-3 flex flex-wrap gap-3">{(["validFrom", "validTo"] as const).map((k) => <label key={k} className="text-xs">{k === "validFrom" ? "Valid from (optional)" : "Valid to (optional)"}<input type="date" className={fieldClass} value={rate[k]} onChange={(e) => setRate({ ...rate, [k]: e.target.value })} /></label>)}<label className="flex min-h-11 items-center gap-2 text-xs"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={rate.promo} onChange={(e) => setRate({ ...rate, promo: e.target.checked })} />Promo price</label></div>
              <Button variant="secondary" size="sm" className="col-span-3 justify-self-start" onClick={(e) => (e.currentTarget.form as HTMLFormElement).requestSubmit()}><Plus className="size-3.5" aria-hidden />Add rate</Button>
              {rateErr && <p role="alert" className="col-span-3 text-xs text-bad">{rateErr}</p>}
            </form>
          </Disclosure>

          <FeeRules vendor={vendor} currency={cur} />
          <ContractCard key={vendor.id} vendor={vendor} />
          <NicheTermsCard key={`nt-${vendor.id}`} vendor={vendor} />
          <VendorLeverage key={`lev-${vendor.id}`} vendor={vendor} />

          <Disclosure title="Monitoring" subtitle={vendor.monitoring.enabled ? "On" : "Off"}>
            <div className="divide-y divide-line px-5">
              <Toggle id="mon-enabled" label="Monitor this vendor" description="Include price changes in Home trend alerts. Existing invoice findings stay visible." checked={vendor.monitoring.enabled} onChange={(v) => actions.updateVendor(vendor.id, { monitoring: { ...vendor.monitoring, enabled: v } })} />
              <Toggle id="mon-notify" label="Notify me of anomalies" description="Show this vendor’s review and due-date reminders in the notification bell." checked={vendor.monitoring.notify} onChange={(v) => actions.updateVendor(vendor.id, { monitoring: { ...vendor.monitoring, notify: v } })} />
              <Toggle id="mon-variable" label="Usage-based billing" description="Charges vary; thresholds are widened 3×." checked={vendor.billing === "variable"} onChange={(v) => actions.updateVendor(vendor.id, { billing: v ? "variable" : "fixed" })} />
              <div className="py-3"><label htmlFor="mon-cat" className="mb-1.5 block text-sm font-medium">Category</label><SelectMenu id="mon-cat" label="Category" value={vendorCategory(vendor, s.invoices)} onChange={(v) => actions.updateVendor(vendor.id, { category: v as VendorCategory })} options={CATEGORIES.map((c) => ({ value: c, label: c }))} /></div>
            </div>
          </Disclosure>
          <VendorRules vendor={vendor} />
      </TabsContent>
      </Tabs>
    </>
  );
}

/** Contract details you enter yourself. Used for the price-cap check and for renewal reminders; nothing is assumed. */
function ContractCard({ vendor }: { vendor: Vendor }) {
  const c = vendor.contract;
  const [renewal, setRenewal] = useState(c?.renewalDate ?? "");
  const [notice, setNotice] = useState(c?.noticeDays !== undefined ? String(c.noticeDays) : "");
  const [cap, setCap] = useState(c?.upliftCapPct ?? "");
  const [cancelled, setCancelled] = useState(c?.cancelledOn ?? "");
  const [minSpend, setMinSpend] = useState(c?.minimumSpend ?? "");
  const [grace, setGrace] = useState(c?.graceDays !== undefined ? String(c.graceDays) : "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [quoteText, setQuoteText] = useState("");
  function extractFromQuote() {
    const parsed = parseContractText(quoteText);
    if (!parsed.matchedNotes.length) return setMsg({ ok: false, text: "No renewal date, notice period, or % cap detected in that text." });
    if (parsed.renewalDate) setRenewal(parsed.renewalDate);
    if (parsed.noticeDays !== undefined) setNotice(String(parsed.noticeDays));
    if (parsed.upliftCapPct) setCap(parsed.upliftCapPct);
    setMsg({ ok: true, text: `Auto-filled from text (${parsed.matchedNotes.join(", ")}). Click Save to apply.` });
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (renewal && parseISO(renewal) === null) return setMsg({ ok: false, text: "Enter the renewal date as a real date." });
    if (notice && !/^\d{1,3}$/.test(notice)) return setMsg({ ok: false, text: "Notice period is a whole number of days, up to 999." });
    if (cap && !/^\d{1,3}(\.\d{1,2})?$/.test(cap)) return setMsg({ ok: false, text: "The price cap is a percentage such as 5 or 7.5." });
    if (cancelled && parseISO(cancelled) === null) return setMsg({ ok: false, text: "Enter the day you ended the agreement as a real date." });
    if (minSpend && !/^\d{1,9}(\.\d{1,2})?$/.test(minSpend)) return setMsg({ ok: false, text: "The minimum spend is an amount such as 500 or 250.50." });
    if (grace && !/^\d{1,2}$/.test(grace)) return setMsg({ ok: false, text: "Grace period is a whole number of days, up to 99." });
    const next = { ...(cancelled ? { cancelledOn: cancelled } : {}), ...(minSpend ? { minimumSpend: minSpend } : {}), ...(grace ? { graceDays: Number(grace) } : {}), ...(renewal ? { renewalDate: renewal } : {}), ...(notice ? { noticeDays: Number(notice) } : {}), ...(cap ? { upliftCapPct: cap } : {}), ...(c?.tariffs?.length ? { tariffs: c.tariffs } : {}), ...(c?.usage?.length ? { usage: c.usage } : {}), ...(c?.niche ? { niche: c.niche } : {}) };
    actions.updateVendor(vendor.id, { contract: Object.keys(next).length ? next : undefined });
    if (cancelled && cancelled !== c?.cancelledOn) void logMilestone({ kind: "cancellation_logged", vendorId: vendor.id, summary: `Agreement with ${vendor.name} ended on ${cancelled}` });
    setMsg({ ok: true, text: Object.keys(next).length ? "Saved. Overbill will use these in its checks and reminders." : "Contract details cleared." });
  }

  return (
    <Disclosure title="Contract & renewal" subtitle="Optional: a price cap and a renewal date">
      <div className="mb-3 rounded-xl border border-border bg-muted/40 p-3">
        <label htmlFor="quote-text" className="block text-xs font-medium text-muted-foreground">Auto-fill from pasted quote or contract text (NL/EN)</label>
        <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
          <input id="quote-text" type="text" placeholder="e.g. Verlenging 01-04-2027, opzegtermijn 1 maand, max 3% indexatie" className={fieldClass} value={quoteText} onChange={(e) => setQuoteText(e.target.value)} />
          <Button type="button" variant="secondary" size="sm" onClick={extractFromQuote}>Extract terms</Button>
        </div>
      </div>
      <form onSubmit={save} className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm font-medium">Renewal date<input type="date" className={`${fieldClass} mt-1.5`} value={renewal} onChange={(e) => setRenewal(e.target.value)} /></label>
        <label className="text-sm font-medium">Notice needed (days)<input inputMode="numeric" placeholder="e.g. 30" className={`${fieldClass} mt-1.5`} value={notice} onChange={(e) => setNotice(e.target.value)} /></label>
        <label className="text-sm font-medium">Price cap (%)<input inputMode="decimal" placeholder="e.g. 5" className={`${fieldClass} mt-1.5`} value={cap} onChange={(e) => setCap(e.target.value)} /></label>
        <label className="text-sm font-medium">Agreement ended on<input type="date" className={`${fieldClass} mt-1.5`} value={cancelled} onChange={(e) => setCancelled(e.target.value)} /></label>
        <label className="text-sm font-medium">Minimum spend per bill<input inputMode="decimal" placeholder="e.g. 500" className={`${fieldClass} mt-1.5`} value={minSpend} onChange={(e) => setMinSpend(e.target.value)} /></label>
        <label className="text-sm font-medium">Grace after due date (days)<input inputMode="numeric" placeholder="e.g. 5" className={`${fieldClass} mt-1.5`} value={grace} onChange={(e) => setGrace(e.target.value)} /></label>
        <p className="text-xs text-muted-foreground sm:col-span-3">A price above the cap is flagged as a likely error. You get a reminder before the notice deadline so you can cancel or renegotiate. Overbill only uses what you enter here.</p>
        <div className="flex items-center gap-3 sm:col-span-3"><Button type="submit" variant="primary" size="sm">Save</Button>{msg && <p role="status" className={msg.ok ? "text-sm text-ok" : "text-sm text-bad"}>{msg.text}</p>}</div>
      </form>
    </Disclosure>
  );
}
