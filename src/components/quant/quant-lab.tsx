"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { D, formatMoney, isValidDecimal } from "@/lib/audit/money";
import { normalizeVendor } from "@/lib/audit/normalize";
import { useAppState, actions } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { isSimulated } from "@/lib/evidence";
import { fmtDate } from "@/lib/format";
import { amountOrRaw } from "@/lib/parse-guards";
import { centsToString, toCents } from "@/lib/quant/extreme/core";
import { isolationScore, MIN_HISTORY, reconstruction, vectorOf } from "@/lib/quant/lab/anomaly";
import { diffInDiff } from "@/lib/quant/lab/did";
import { dripRatio, inertia } from "@/lib/quant/lab/friction";
import { kalmanStep } from "@/lib/quant/lab/kalman";
import { rankPlans, usageOf } from "@/lib/quant/lab/optimizer";
import { cadence, lombScargle } from "@/lib/quant/lab/periodicity";
import { parseTiers } from "@/lib/quant/tariff";
import { vendorCategory } from "@/lib/vendor-category";
import type { Currency, Invoice, RatePlan, Vendor } from "@/lib/types";
import { Button, Disclosure, fieldClass } from "@/components/ui";

const pct = (v: number) => `${v > 0 ? "+" : ""}${(v * 100).toFixed(1)}%`;
const EMPTY: RatePlan = { name: "", tiers: "", included: "", standingPerMonth: "", cashback: "" };

function Section({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return <section className="min-w-0 space-y-1"><h4 className="font-semibold">{title}</h4>{children}<p className="text-xs text-muted-foreground">{note}</p></section>;
}
const Need = ({ children }: { children: React.ReactNode }) => <p className="text-muted-foreground">{children}</p>;

/** `invoices` is this vendor's bills with duplicates already taken out, so a bill entered twice is not counted twice. */
export function QuantLab({ vendor, currency, invoices }: { vendor: Vendor; currency: Currency; invoices: Invoice[] }) {
  return <Disclosure className="mb-4" title="Quant lab" subtitle="Cycles, price steps, causal cost, plan comparison and more"><Lab vendor={vendor} currency={currency} invoices={invoices} /></Disclosure>;
}

function Lab({ vendor, currency, invoices }: { vendor: Vendor; currency: Currency; invoices: Invoice[] }) {
  const state = useAppState();
  const m = (c: number) => formatMoney(centsToString(c), currency);
  const d = useMemo(() => {
    const real = state.invoices.filter((i) => !i.isCredit && !i.voided && !isSimulated(i) && i.currency === currency).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
    const unique = new Set(invoices.map((i) => i.id));
    const own = real.filter((i) => unique.has(i.id));
    const latest = own[own.length - 1];
    const vectors = own.slice(0, -1).map(vectorOf), x = latest ? vectorOf(latest) : [];
    const points = own.map((i) => ({ date: i.date, cents: toCents(i.total) }));
    // One price series per line description, newest bill's lines only.
    const steps = (latest?.lineItems ?? []).filter((l) => l.kind === "item").flatMap((l) => {
      const key = normalizeVendor(l.description);
      const series = own.flatMap((i) => i.lineItems.filter((o) => o.kind === "item" && normalizeVendor(o.description) === key).slice(0, 1).map((o) => Number(o.unitPrice)));
      const read = kalmanStep(series);
      return read ? [{ label: l.description, read }] : [];
    }).slice(0, 8);
    const category = vendorCategory(vendor, real);
    const controls = state.vendors.filter((v) => v.id !== vendor.id && vendorCategory(v, real) === category)
      .map((v) => real.filter((i) => i.vendorId === v.id).map((i) => ({ date: i.date, cents: toCents(i.total) }))).filter((r) => r.length >= 4);
    return {
      own, latest, points, steps, controls, category,
      forest: latest ? isolationScore(vectors, x, latest.id) : null,
      rebuild: latest ? reconstruction(vectors, x) : null,
      cad: cadence(points), peak: lombScargle(points), drip: dripRatio(own), sunk: inertia(own, vendor.lastUsedOn, today()),
    };
  }, [state.invoices, state.vendors, vendor, currency, invoices]);

  const dates = d.own.slice(3, -1).map((i) => i.date);
  const [changeDate, setChangeDate] = useState("");
  const on = changeDate || dates[dates.length - 1] || "";
  const did = on ? diffInDiff(d.points, d.controls, on) : null;

  const [match, setMatch] = useState(d.latest?.lineItems.find((l) => l.kind === "item")?.description ?? "");
  const [plan, setPlan] = useState(EMPTY);
  const [err, setErr] = useState("");
  const usage = useMemo(() => usageOf(d.own, match), [d.own, match]);
  const plans = vendor.ratePlans ?? [];
  const ranked = usage ? rankPlans(usage, plans, currency) : [];

  function addPlan(e: React.FormEvent) {
    e.preventDefault();
    const clean: RatePlan = { name: plan.name.trim().slice(0, 80), tiers: plan.tiers.trim() };
    for (const k of ["included", "standingPerMonth", "cashback"] as const) {
      const v = amountOrRaw(plan[k] ?? "");
      if (!v) continue;
      if (!isValidDecimal(v) || D(v).lt(0)) return setErr("Amounts must be zero or more.");
      clean[k] = v;
    }
    if (!clean.name || !parseTiers(clean.tiers)) return setErr("Give a name, and prices such as :0.28 or 100:0.30, :0.22 (the last step has no limit).");
    if (plans.length >= 8) return setErr("Eight plans is the limit. Remove one first.");
    actions.updateVendor(vendor.id, { ratePlans: [...plans, clean] });
    setPlan(EMPTY); setErr("");
  }

  if (!d.latest) return <p className="text-sm text-muted-foreground">Add a bill from this vendor in {currency} first.</p>;

  return (
    <div className="space-y-6 text-sm tabular-nums">
      <p className="text-xs text-muted-foreground">Signals to look into. They do not change findings or amounts at stake, and everything is calculated on this device. <Link href="/methodology" className="underline">How each one works</Link>.</p>

      <Section title="Billing rhythm" note="Lomb–Scargle periodogram on the real bill dates, kept only if shuffled amounts rarely do as well.">
        {!d.cad ? <Need>Needs bills on at least 5 different dates.</Need> : <p>Typically every {d.cad.gapDays} days.{d.cad.fourWeekly && <strong> That is 13 bills a year, not 12.</strong>}</p>}
        {d.peak ? <p>Amounts repeat about every <strong>{Math.round(d.peak.periodDays)} days</strong> (p = {d.peak.pValue.toFixed(3)}).</p> : <Need>{d.points.length < 8 ? "Amount cycles need 8 bills." : "No amount cycle beats chance."}</Need>}
      </Section>

      <Section title="Unit price steps" note="One-dimensional Kalman filter on each line's unit price. It sees your billed price, not the wholesale market, so it cannot separate a markup from a market move.">
        {!d.steps.length ? <Need>Needs the same line on 5 bills.</Need> : <ul>{d.steps.map(({ label, read }) => <li key={label}>{label}: expected {read.expected.toFixed(4)}, billed {read.observed}{read.flagged ? <strong> ({pct(read.stepPct / 100)}, a real step)</strong> : " (within noise)"}</li>)}</ul>}
      </Section>

      <Section title="What did a change cost?" note="Difference-in-differences on log totals. It reads as causal only if this vendor would have moved like the comparison vendors without the change.">
        {!dates.length ? <Need>Needs 5 bills: at least 3 before the change and 2 from it onwards.</Need> : <>
          <label className="block text-xs">The terms changed from the bill dated<select className={fieldClass} value={on} onChange={(e) => setChangeDate(e.target.value)}>{dates.map((x, i) => <option key={x + i} value={x}>{fmtDate(x)}</option>)}</select></label>
          {did && <><p>Bills moved {pct(did.ownChange)}{did.controlChange !== null && <>; {did.controls} other {d.category} vendor{did.controls === 1 ? "" : "s"} moved {pct(did.controlChange)}</>}.</p>
            <p><strong>{did.controlChange === null ? "Before/after difference" : "Estimated effect"}: {pct(did.effect)}, {m(did.centsPerBill)} a bill, {m(did.totalCents)} over {did.after} bills.</strong></p>
            {did.range && <p>Using one comparison vendor at a time: {pct(did.range[0])} to {pct(did.range[1])}.</p>}
            {did.controlChange === null && <p className="text-warn">No comparison vendor with bills on both sides, so this is not a causal estimate: season or market changes are mixed in.</p>}</>}</>}
      </Section>

      <Section title="Cheaper plan?" note="Every plan is priced on your own quantities and the cheapest wins. Enter prices without tax, per billing period. Check exit fees and contract length yourself.">
        <label className="block text-xs">Usage line contains<input className={fieldClass} maxLength={200} value={match} onChange={(e) => setMatch(e.target.value)} /></label>
        {!usage ? <Need>Needs 3 bills with that line, spanning 8 weeks or more.</Need> : <>
          <p>You were billed about {m(usage.billedCents)} a year for this line.{usage.spanDays < 330 && " Less than a year of bills, so seasons are not covered."}</p>
          {ranked.length > 0 && <ul>{ranked.map((r, i) => <li key={r.name + i}>{i === 0 ? <strong>{r.name}</strong> : r.name}: {m(r.yearCents)} a year{r.firstYearCents !== r.yearCents && ` (${m(r.firstYearCents)} in year one with cashback)`}, {r.savingCents > 0 ? `saves ${m(r.savingCents)}` : `costs ${m(-r.savingCents)} more`}</li>)}</ul>}</>}
        {plans.length > 0 && <ul className="flex flex-wrap gap-2">{plans.map((p, i) => <li key={p.name + i}><Button variant="secondary" size="sm" onClick={() => actions.updateVendor(vendor.id, { ratePlans: plans.filter((_, j) => j !== i) })}>Remove {p.name}</Button></li>)}</ul>}
        <form onSubmit={addPlan} className="grid grid-cols-2 gap-2">
          {([["name", "Plan name"], ["tiers", "Prices, e.g. :0.28"], ["included", "Units included"], ["standingPerMonth", "Standing charge a month"], ["cashback", "Cashback, one-off"]] as const).map(([k, label]) => (
            <label key={k} className="text-xs">{label}<input className={fieldClass} maxLength={300} value={plan[k] ?? ""} onChange={(e) => setPlan({ ...plan, [k]: e.target.value })} /></label>))}
          <Button variant="secondary" size="sm" className="self-end justify-self-start" onClick={(e) => (e.currentTarget.form as HTMLFormElement).requestSubmit()}>Add plan</Button>
          {err && <p role="alert" className="col-span-2 text-xs text-bad">{err}</p>}
        </form>
      </Section>

      <Section title="Unusual combinations" note={`Two unsupervised scores on the newest bill (${fmtDate(d.latest.date)}) against earlier ones: an isolation forest and a linear autoencoder. Unusual does not mean wrong.`}>
        {!d.forest || !d.rebuild ? <Need>Needs {MIN_HISTORY} earlier bills.</Need> : <>
          <p>Isolation score <strong>{d.forest.toFixed(2)}</strong> (about 0.50 is ordinary; towards 1 is unusual).</p>
          <p>Rebuild error {d.rebuild.error.toFixed(2)}, higher than {Math.round(d.rebuild.percentile * 100)}% of earlier bills; furthest off: {d.rebuild.worst}.</p></>}
      </Section>

      <Section title="Fees on top of the price" note="Fee lines and surcharge-worded lines as a share of the amount before tax, over all bills. A high share is not by itself unlawful.">
        {d.drip && <p><strong>{(d.drip.ratio * 100).toFixed(1)}%</strong>: {m(d.drip.feeCents)} in fees on top of {m(d.drip.baseCents)}.{d.drip.lines.length > 0 && ` Includes: ${d.drip.lines.join(", ")}.`}</p>}
      </Section>

      <Section title="Still worth it?" note="Counts bills marked paid. Overbill cannot see whether you use a service, so the date is yours to enter.">
        <label className="block text-xs">Last time you used it<input type="date" max={today()} className={fieldClass} value={vendor.lastUsedOn ?? ""} onChange={(e) => actions.updateVendor(vendor.id, { lastUsedOn: e.target.value || undefined })} /></label>
        {!d.sunk ? <Need>No bills marked paid yet.</Need> : <><p>You have paid {m(d.sunk.paidCents)} over {d.sunk.months} month{d.sunk.months === 1 ? "" : "s"}.</p>
          {d.sunk.idleDays !== null && d.sunk.idleDays > 60 && <p><strong>Not used for {d.sunk.idleDays} days{d.sunk.idleCents ? `, and ${m(d.sunk.idleCents)} billed and paid since` : ""}.</strong> What you already spent is gone either way; decide on the next bill.</p>}</>}
      </Section>
    </div>
  );
}
