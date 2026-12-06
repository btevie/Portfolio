"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Button, Card, Disclosure, fieldClass, PageHeader, Pill, SectionHeader } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { normalizeDescription } from "@/lib/audit/normalize";
import { useAppState, actions } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { fmtDate } from "@/lib/format";
import { CATEGORY_LABEL } from "@/lib/parity/bills";
import type { PlayContext } from "@/lib/parity/playbooks";
import { billWatch, promoTariff, type PromoCliff } from "@/lib/parity/watch";
import { PlaybookView } from "./playbook-view";

const when = (d: number) => (d < 0 ? "ended" : d === 0 ? "ends today" : `${d} day${d === 1 ? "" : "s"} left`);
const linkClass = "inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline";

export function WatchView() {
  const state = useAppState();
  const day = today();
  const w = useMemo(() => billWatch(state, day), [state, day]);
  const base = (c: { vendorName: string; currency: string }) => ({ vendorName: c.vendorName, currency: c.currency, sender: state.user.name });
  const cliffContext = (c: PromoCliff): PlayContext => ({ ...base(c), kind: "promo_cliff", category: c.category, detail: `My promotional rate for “${c.match}” (${formatMoney(c.promoPrice, c.currency)}) ends on ${c.ends}, after which it becomes ${formatMoney(c.standardPrice, c.currency)}.` });
  return (
    <>
      <PageHeader title="Subscriptions and price watch" description="Price creep, overlapping plans and promos about to expire, from the bills saved on this device." />
      <Card className="mb-4">
        <SectionHeader title="Promo cliffs and next-bill shock" description="Projected at unchanged usage. An estimate, not a bill." />
        {w.cliffs.length === 0 ? <p className="px-5 py-4 text-sm text-muted-foreground">No entered promo ends in the next 120 days.</p> : (
          <ul className="divide-y divide-line">{w.cliffs.map((c, n) => (
            <li key={`${c.vendorId}-${c.match}-${c.ends}-${n}`} className="space-y-1 px-5 py-4 text-sm">
              <p className="flex flex-wrap items-center gap-2"><strong>{c.vendorName}</strong><span>“{c.match}”</span><Pill tone={c.daysLeft <= 30 ? "bad" : "warn"}>{when(c.daysLeft)}</Pill></p>
              <p className="num">{formatMoney(c.promoPrice, c.currency)} → {formatMoney(c.standardPrice, c.currency)} after {fmtDate(c.ends)}</p>
              {c.projectedTotal ? <p className="num">Next bill around {fmtDate(c.nextBillDate!)}: <strong>{formatMoney(c.projectedTotal, c.currency)}</strong> instead of {formatMoney(c.currentTotal!, c.currency)} ({formatMoney(c.shock!, c.currency, { signed: true })})</p>
                : <p className="text-muted-foreground">No saved bill has a matching line, so no next-bill amount is projected.</p>}
              <Disclosure title="Negotiate or cancel"><PlaybookView context={cliffContext(c)} /></Disclosure>
            </li>
          ))}</ul>
        )}
        {w.hints.map((h) => <p key={h.invoiceId} className="border-t border-line px-5 py-3 text-sm"><Link className="font-medium text-primary hover:underline" href={`/invoices/${h.invoiceId}`}>{h.vendorName}</Link>: “{h.description}” looks introductory, but no end date is saved. Add it below.</p>)}
        <PromoForm />
      </Card>
      <Card className="mb-4">
        <SectionHeader title="Price increases that crept in" description="Latest unit price against the first one saved for the same line." />
        {w.creep.length === 0 ? <p className="px-5 py-4 text-sm text-muted-foreground">No recurring line costs more than it first did. Two or more bills per vendor are needed.</p> : (
          <ul className="divide-y divide-line">{w.creep.map((c) => (
            <li key={`${c.invoiceId}-${c.service}`} className="space-y-1 px-5 py-4 text-sm">
              <p className="flex flex-wrap items-center gap-2"><strong>{c.vendorName}</strong><Pill>{CATEGORY_LABEL[c.category]}</Pill><Pill tone="warn">+{c.pct}%</Pill></p>
              <p className="num">{c.description}: {c.from} ({fmtDate(c.fromDate)}) → {c.to} {c.currency}; {formatMoney(c.extraPerBill, c.currency)} more per bill before tax{c.steps > 1 ? `, in ${c.steps} steps` : ""}</p>
              <Link className={linkClass} href={`/invoices/${c.invoiceId}`}>Open the latest bill</Link>
              <Disclosure title="Negotiate or cancel"><PlaybookView context={{ ...base(c), kind: "price_increase", category: c.category, detail: `The price of “${c.description}” rose from ${c.from} to ${c.to} ${c.currency} (+${c.pct}%) between ${c.fromDate} and ${c.toDate}.` }} /></Disclosure>
            </li>
          ))}</ul>
        )}
      </Card>
      <Card>
        <SectionHeader title="Overlapping plans" description="Possible, not confirmed: you may need both." />
        {w.overlaps.length === 0 ? <p className="px-5 py-4 text-sm text-muted-foreground">No overlap spotted.</p> : (
          <ul className="divide-y divide-line">{w.overlaps.map((o) => (
            <li key={`${o.vendorId}-${o.headline}`} className="space-y-1 px-5 py-4 text-sm">
              <p><strong>{o.vendorName}</strong>: {o.headline}</p><p className="text-muted-foreground">{o.detail}</p>
              <Disclosure title="Negotiate or cancel"><PlaybookView context={{ ...base(o), kind: "overlap", category: "subscription", detail: o.detail }} /></Disclosure>
            </li>
          ))}</ul>
        )}
      </Card>
    </>
  );
}

function PromoForm() {
  const state = useAppState();
  const empty = { vendorId: "", match: "", promoPrice: "", standardPrice: "", ends: "", currency: "" }; // blank means the current settings currency, resolved when used so it follows the saved settings after they load
  const [v, setV] = useState(empty);
  const [msg, setMsg] = useState("");
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  function save(e: React.FormEvent) {
    e.preventDefault();
    const vendor = state.vendors.find((x) => x.id === v.vendorId);
    if (!vendor) return setMsg("Pick a vendor.");
    const t = promoTariff({ ...v, currency: v.currency.trim() || state.settings.currency });
    if (typeof t === "string") return setMsg(t);
    const tariffs = vendor.contract?.tariffs ?? [];
    // Bill checks use the first rule that matches a line, so the promo replaces a rule with the same wording and otherwise goes ahead of any overlapping one.
    const key = (m: string) => normalizeDescription(m);
    const rest = tariffs.filter((x) => !(x.currency === t.currency && key(x.match) === key(t.match))); // an update replaces the same wording, then is placed again
    if (rest.length >= 20) return setMsg("This vendor already has 20 price rules. Remove one on the bill page first.");
    const overlap = rest.findIndex((x) => x.currency === t.currency && (key(x.match).includes(key(t.match)) || key(t.match).includes(key(x.match))));
    const next = overlap >= 0 ? [...rest.slice(0, overlap), t, ...rest.slice(overlap)] : [...rest, t];
    actions.updateVendor(vendor.id, { contract: { ...vendor.contract, tariffs: next } });
    setV(empty); setMsg("Promo saved.");
  }
  const input = (k: keyof typeof empty, label: string, type = "text") => <label className="text-sm font-medium">{label}<input type={type} maxLength={120} className={`${fieldClass} mt-1`} value={v[k] || (k === "currency" ? state.settings.currency : "")} onChange={set(k)} /></label>;
  return (
    <div className="border-t border-line p-3">
      <Disclosure title="Add a promo or introductory rate" subtitle="From your contract or welcome letter. Bill checks use it too">
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium">Vendor<select className={`${fieldClass} mt-1`} value={v.vendorId} onChange={set("vendorId")}><option value="">Choose…</option>{state.vendors.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          {input("match", "Word on the bill line")}
          {input("ends", "Promo ends", "date")}
          {input("promoPrice", "Promo unit price")}
          {input("standardPrice", "Price afterwards")}
          {input("currency", "Currency")}
          <div className="flex items-center gap-3 sm:col-span-3"><Button type="submit" variant="primary">Save promo</Button><span role="status" className="text-sm text-muted-foreground">{msg}</span></div>
        </form>
      </Disclosure>
    </div>
  );
}
