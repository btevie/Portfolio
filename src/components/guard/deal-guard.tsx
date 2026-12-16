"use client";
import { senderName } from "@/lib/sender";
import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, Copy, Eye, Trash2 } from "lucide-react";
import { Button, Card, Field, fieldClass, Pill, SectionHeader } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { actions, useAppState } from "@/lib/data/store";
import { copySensitive } from "@/lib/clipboard";
import { fmtDate } from "@/lib/format";
import { DEAL_LABEL, STATE_LABEL, dealLetter, dealStatuses, type DealStatus } from "@/lib/guard/deals";
import { evaluateTier } from "@/lib/guard/tier";
import type { DealKind, TierSpec } from "@/lib/types";

const money = (n: string, c: string) => formatMoney(n, c as never);
const TONE = { waiting: "info", verified: "ok", short: "warn", missed: "bad", lapsed: "bad" } as const;

function TierPreview({ currency, f }: { currency: string; f: Form }) {
  const ok = (v: string) => /^\d+(\.\d{1,6})?$/.test(v.trim());
  if (!ok(f.baseMonthly) || !ok(f.newMonthly)) return null;
  const spec = (plan: string, speed: string, allow: string, unl: boolean): TierSpec => ({ ...(plan.trim() ? { plan: plan.trim() } : {}), ...(ok(speed) ? { speedMbps: speed.trim() } : {}), ...(ok(allow) ? { allowance: allow.trim() } : {}), ...(unl ? { unlimited: true } : {}) });
  const r = evaluateTier({ currency, baseMonthly: f.baseMonthly.trim(), newMonthly: f.newMonthly.trim(), ...(ok(f.standardMonthly) ? { standardMonthly: f.standardMonthly.trim() } : {}), ...(/^\d+$/.test(f.promoMonths) ? { promoMonths: Number(f.promoMonths) } : {}),
    baseline: spec(f.basePlan, f.baseSpeed, f.baseAllow, f.baseUnl), offer: spec(f.newPlan, f.newSpeed, f.newAllow, f.newUnl) });
  return (
    <div role="status" aria-live="polite" className="rounded-xl border border-line bg-muted/40 p-4 text-sm sm:col-span-2" data-testid="tier-preview">
      <p className="flex flex-wrap items-center gap-2 font-medium">Same-tier check <Pill tone={r.verdict === "clean" ? "ok" : r.verdict === "caution" ? "warn" : "bad"}>{r.verdict === "clean" ? "Same service" : r.verdict === "caution" ? "Read the small print" : "This is a downgrade"}</Pill></p>
      <dl className="mt-2 grid gap-x-6 gap-y-2 sm:grid-cols-2 [&>div]:items-baseline [&_dd]:text-right">
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Headline saving</dt><dd className="num line-through decoration-muted-foreground/60">{money(r.headlineAnnual, currency)} / year</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Real saving, averaged over 2 years</dt><dd className="num font-semibold">{money(r.netAnnual, currency)} / year</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Next 12 months</dt><dd className="num">{money(r.firstYear, currency)}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">After any promo ends</dt><dd className="num">{money(r.steadyAnnual, currency)} / year</dd></div>
        {!r.sameTier && <div className="flex justify-between gap-3 sm:col-span-2"><dt className="text-muted-foreground">Counted as a saving (like for like)</dt><dd className="num font-semibold">{money(r.countableAnnual, currency)} / year</dd></div>}
      </dl>
      {r.flags.length > 0 && <ul className="mt-3 space-y-1">{r.flags.map((x) => <li key={x.kind} className="flex items-start gap-2"><AlertTriangle aria-hidden className={`mt-0.5 size-4 shrink-0 ${x.severity === "downgrade" ? "text-bad" : "text-warn"}`} />{x.text}</li>)}</ul>}
    </div>
  );
}

interface Form { vendorId: string; kind: DealKind; promisedOn: string; amount: string; referenceTotal: string; feeMatch: string; note: string;
  baseMonthly: string; newMonthly: string; standardMonthly: string; promoMonths: string; basePlan: string; newPlan: string; baseSpeed: string; newSpeed: string; baseAllow: string; newAllow: string; baseUnl: boolean; newUnl: boolean }
const blank = (): Form => ({ vendorId: "", kind: "discount", promisedOn: today(), amount: "", referenceTotal: "", feeMatch: "", note: "", baseMonthly: "", newMonthly: "", standardMonthly: "", promoMonths: "", basePlan: "", newPlan: "", baseSpeed: "", newSpeed: "", baseAllow: "", newAllow: "", baseUnl: false, newUnl: false });

function LogDeal() {
  const state = useAppState();
  const [f, setF] = useState<Form>(blank);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [compare, setCompare] = useState(false);
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const vendor = state.vendors.find((v) => v.id === f.vendorId);
  const currency = state.invoices.find((i) => i.vendorId === f.vendorId)?.currency ?? state.settings.currency;
  const spec = (plan: string, speed: string, allow: string, unl: boolean): TierSpec | undefined => { const t: TierSpec = { ...(plan.trim() ? { plan: plan.trim() } : {}), ...(speed.trim() ? { speedMbps: speed.trim() } : {}), ...(allow.trim() ? { allowance: allow.trim() } : {}), ...(unl ? { unlimited: true } : {}) }; return Object.keys(t).length ? t : undefined; };
  function pickVendor(id: string) {
    const last = state.invoices.filter((i) => i.vendorId === id && !i.isCredit).sort((a, b) => b.date.localeCompare(a.date))[0];
    setF({ ...f, vendorId: id, referenceTotal: last ? last.total : f.referenceTotal });
  }
  function save(e: React.FormEvent) {
    e.preventDefault();
    const opt = (v: string) => (v.trim() ? v.trim() : undefined);
    const r = actions.addDeal({
      vendorId: f.vendorId, currency, kind: f.kind, promisedOn: f.promisedOn, amount: f.amount.trim(),
      ...(f.kind === "discount" ? { referenceTotal: opt(f.referenceTotal) } : {}), ...(f.kind === "fee_waiver" ? { feeMatch: opt(f.feeMatch) } : {}),
      baseline: spec(f.basePlan, f.baseSpeed, f.baseAllow, f.baseUnl), offer: spec(f.newPlan, f.newSpeed, f.newAllow, f.newUnl),
      baseMonthly: opt(f.baseMonthly), newMonthly: opt(f.newMonthly), standardMonthly: opt(f.standardMonthly), ...(/^\d+$/.test(f.promoMonths) ? { promoMonths: Number(f.promoMonths) } : {}), note: opt(f.note),
    });
    if (r.ok) { setF(blank()); setMsg({ ok: true, text: `On watch. The next ${vendor?.name ?? "vendor"} bill you save here is checked to the cent.` }); } else setMsg({ ok: false, text: r.error });
  }
  const amountLabel = f.kind === "discount" ? "Cut per bill (on the total you pay)" : f.kind === "fee_waiver" ? "Fee that should be waived" : "Credit promised";
  return (
    <Card className="mb-4">
      <SectionHeader title="Log a deal" description="Write down what the vendor promised. Overbill checks the next bill you save from that vendor and re-opens the alert if the promise is not on it, to the exact cent. It also compares the new plan with the old one, so a cheaper bill that is really a downgrade shows up." />
      <form onSubmit={save} className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5" noValidate>
        <Field label="Vendor" htmlFor="dg-vendor"><select id="dg-vendor" className={fieldClass} value={f.vendorId} onChange={(e) => pickVendor(e.target.value)}><option value="">Choose…</option>{state.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
        <Field label="What was promised" htmlFor="dg-kind"><select id="dg-kind" className={fieldClass} value={f.kind} onChange={set("kind")}>{(Object.keys(DEAL_LABEL) as DealKind[]).map((k) => <option key={k} value={k}>{DEAL_LABEL[k]}</option>)}</select></Field>
        <Field label={`${amountLabel} (${currency})`} htmlFor="dg-amt"><input id="dg-amt" inputMode="decimal" autoComplete="off" enterKeyHint="next" className={fieldClass} value={f.amount} onChange={set("amount")} /></Field>
        <Field label="Promised on" htmlFor="dg-date"><input id="dg-date" type="date" className={fieldClass} value={f.promisedOn} onChange={set("promisedOn")} /></Field>
        {f.kind === "discount" && <Field label="Last bill total before the deal" htmlFor="dg-ref" hint="The next bill is compared with this figure."><input id="dg-ref" inputMode="decimal" autoComplete="off" enterKeyHint="next" className={fieldClass} value={f.referenceTotal} onChange={set("referenceTotal")} /></Field>}
        {f.kind === "fee_waiver" && <Field label="Words from the fee's line" htmlFor="dg-fee" hint="For example: late fee, activation."><input id="dg-fee" className={fieldClass} maxLength={80} value={f.feeMatch} onChange={set("feeMatch")} /></Field>}
        <Field label="Note (optional)" htmlFor="dg-note"><input id="dg-note" className={fieldClass} maxLength={300} placeholder="Who agreed it, a reference number" value={f.note} onChange={set("note")} /></Field>
        <details className="group rounded-xl border border-line sm:col-span-2" open={compare} onToggle={(e) => setCompare(e.currentTarget.open)}>
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 text-sm font-medium">Same-tier check (optional)<span className="text-xs font-normal text-muted-foreground">Catches downgrades and promo cliffs</span></summary>
          <div className="grid grid-cols-2 gap-x-3 gap-y-4 border-t border-line p-4 sm:grid-cols-3 sm:gap-x-4">
          <Field label="Old price per month" htmlFor="dg-bm"><input id="dg-bm" inputMode="decimal" autoComplete="off" enterKeyHint="next" className={fieldClass} value={f.baseMonthly} onChange={set("baseMonthly")} /></Field>
          <Field label="New price per month" htmlFor="dg-nm"><input id="dg-nm" inputMode="decimal" autoComplete="off" enterKeyHint="next" className={fieldClass} value={f.newMonthly} onChange={set("newMonthly")} /></Field>
          <Field label="Price after the promo" htmlFor="dg-sm" hint="Blank: back to the old price."><input id="dg-sm" inputMode="decimal" autoComplete="off" enterKeyHint="next" className={fieldClass} value={f.standardMonthly} onChange={set("standardMonthly")} /></Field>
          <Field label="Promo lasts (months)" htmlFor="dg-pm" hint="Blank: permanent."><input id="dg-pm" inputMode="numeric" className={fieldClass} value={f.promoMonths} onChange={set("promoMonths")} /></Field>
          <Field label="Old plan name" htmlFor="dg-bp"><input id="dg-bp" className={fieldClass} maxLength={80} value={f.basePlan} onChange={set("basePlan")} /></Field>
          <Field label="New plan name" htmlFor="dg-np"><input id="dg-np" className={fieldClass} maxLength={80} value={f.newPlan} onChange={set("newPlan")} /></Field>
          <Field label="Old speed (Mbps)" htmlFor="dg-bs"><input id="dg-bs" inputMode="decimal" autoComplete="off" enterKeyHint="next" className={fieldClass} value={f.baseSpeed} onChange={set("baseSpeed")} /></Field>
          <Field label="New speed (Mbps)" htmlFor="dg-ns"><input id="dg-ns" inputMode="decimal" autoComplete="off" enterKeyHint="next" className={fieldClass} value={f.newSpeed} onChange={set("newSpeed")} /></Field>
          <span className="hidden sm:block" />
          <Field label="Old data or usage allowance" htmlFor="dg-ba"><input id="dg-ba" inputMode="decimal" autoComplete="off" enterKeyHint="next" className={fieldClass} value={f.baseAllow} onChange={set("baseAllow")} disabled={f.baseUnl} /></Field>
          <Field label="New data or usage allowance" htmlFor="dg-na"><input id="dg-na" inputMode="decimal" autoComplete="off" enterKeyHint="next" className={fieldClass} value={f.newAllow} onChange={set("newAllow")} disabled={f.newUnl} /></Field>
          <span className="hidden sm:block" />
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[var(--primary)]" checked={f.baseUnl} onChange={(e) => setF({ ...f, baseUnl: e.target.checked })} />Old plan was unlimited</label>
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[var(--primary)]" checked={f.newUnl} onChange={(e) => setF({ ...f, newUnl: e.target.checked })} />New plan is unlimited</label>
          </div>
        </details>
        <TierPreview currency={currency} f={f} />
        <div className="flex flex-col gap-3 sm:col-span-2 sm:flex-row sm:items-center"><Button type="submit" variant="primary" className="w-full sm:w-auto"><Eye aria-hidden className="size-4" />Put on watch</Button><span role="status" aria-live="polite" className={msg?.ok ? "text-sm text-ok" : "text-sm text-bad"}>{msg?.text}</span></div>
      </form>
    </Card>
  );
}

function DealRow({ s, sender }: { s: DealStatus; sender: string }) {
  const d = s.deal, l = s.latest;
  const Icon = s.state === "verified" ? CheckCircle2 : s.state === "waiting" ? Clock3 : AlertTriangle;
  const tier = d.baseMonthly && d.newMonthly ? evaluateTier({ currency: d.currency, baseMonthly: d.baseMonthly, newMonthly: d.newMonthly, standardMonthly: d.standardMonthly, promoMonths: d.promoMonths, baseline: d.baseline, offer: d.offer }) : null;
  const [copied, setCopied] = useState(false);
  return (
    <li className="space-y-2 px-4 py-4 text-sm sm:px-5" data-testid="deal-row">
      <div className="flex flex-wrap items-center gap-2">
        <Icon aria-hidden className={`size-4 ${s.state === "verified" ? "text-ok" : s.state === "waiting" ? "text-muted-foreground" : "text-bad"}`} />
        <strong>{d.vendorName}</strong><span className="text-muted-foreground">{DEAL_LABEL[d.kind]}: {money(d.amount, d.currency)}, promised {fmtDate(d.promisedOn)}</span>
        <Pill tone={TONE[s.state]}>{STATE_LABEL[s.state]}</Pill>
        {s.state === "waiting" && s.waitingDays !== null && <span className="text-xs text-muted-foreground">{s.waitingDays} day{s.waitingDays === 1 ? "" : "s"} so far</span>}
      </div>
      {l && <p className="text-muted-foreground">Bill {l.number} ({fmtDate(l.date)}): promised <span className="num">{money(l.expected, d.currency)}</span>, landed <span className="num font-medium text-foreground">{money(l.landed, d.currency)}</span>{!l.ok && <>, short by <span className="num font-medium text-bad">{money(l.shortfall, d.currency)}</span></>}. {l.evidence}</p>}
      {s.checks.length > 1 && <p className="text-xs text-muted-foreground">Checked on {s.checks.length} bills: {s.checks.map((c) => `${fmtDate(c.date)} ${c.ok ? "ok" : "not applied"}`).join(", ")}.</p>}
      {tier && tier.flags.length > 0 && <ul className="space-y-1 text-muted-foreground">{tier.flags.map((x) => <li key={x.kind} className="flex gap-2"><AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0 text-warn" />{x.text}</li>)}</ul>}
      {tier && <p className="text-muted-foreground">Real saving {money(tier.countableAnnual, d.currency)} a year{tier.inflatedBy !== "0.00" && <> (the headline said {money(tier.headlineAnnual, d.currency)})</>}.</p>}
      {d.note && <p className="text-xs text-muted-foreground">{d.note}</p>}
      <div className="flex flex-col gap-0 sm:flex-row sm:flex-wrap sm:gap-x-4">
        {s.open && <>
          <button type="button" className="inline-flex min-h-11 cursor-pointer items-center gap-1 text-sm font-medium text-primary hover:underline" onClick={() => { void copySensitive(dealLetter(s, sender)).then(() => setCopied(true)); }}><Copy aria-hidden className="size-4" />{copied ? "Letter copied" : "Copy a message to the vendor"}</button>
          <button type="button" className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-muted-foreground hover:underline" onClick={() => actions.ackDeal(d.id, l?.invoiceId ?? null)}>Set aside until the next bill</button>
        </>}
        <button type="button" className="inline-flex min-h-11 cursor-pointer items-center gap-1 text-sm font-medium text-destructive hover:underline" onClick={() => actions.removeDeal(d.id)}><Trash2 aria-hidden className="size-4" />Remove</button>
      </div>
    </li>
  );
}

export function DealGuard() {
  const state = useAppState();
  const statuses = useMemo(() => dealStatuses(state, today()), [state]);
  return (
    <>
      <LogDeal />
      <Card className="mb-4">
        <SectionHeader title="Deals on watch" description="Each one is compared with the vendor's next saved bill. A deal that is not there, or is short by even one cent, is re-opened here." />
        {statuses.length === 0 ? <p className="p-4 text-sm text-muted-foreground sm:p-5">Nothing on watch. Log a discount, a fee waiver or a credit after a call and it will be checked for you.</p>
          : <ul className="divide-y divide-line">{statuses.map((s) => <DealRow key={s.deal.id} s={s} sender={senderName(state.user)} />)}</ul>}
      </Card>
    </>
  );
}
