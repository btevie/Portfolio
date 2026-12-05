"use client";
import { useState } from "react";
import { Button, Disclosure, Field, fieldClass } from "@/components/ui";
import { copySensitive } from "@/lib/clipboard";
import { useAppState } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { fmtDate } from "@/lib/format";
import { BATTLE_CARDS, buildClaim, cancelLetter, CLAIM_LABEL, noticePlan, sepaRevocation, type ClaimKind } from "@/lib/playbook";

function Draft({ label, text }: { label: string; text: string }) {
  const [msg, setMsg] = useState("");
  return <div className="mt-3"><textarea readOnly aria-label={label} className={`${fieldClass} h-40 py-2`} value={text} /><Button size="sm" onClick={async () => { try { await copySensitive(text); setMsg("Copied. Nothing was sent."); } catch { setMsg("Select the text and copy it."); } }}>Copy</Button><span role="status" className="ml-2 text-xs text-muted-foreground">{msg}</span></div>;
}

export function Playbook() {
  const s = useAppState(), now = today();
  const [vendorId, setVendor] = useState("");
  const vendor = s.vendors.find((v) => v.id === vendorId) ?? s.vendors[0];
  const [renewal, setRenewal] = useState(""), [notice, setNotice] = useState("");
  const date = renewal || vendor?.contract?.renewalDate || "", days = notice || String(vendor?.contract?.noticeDays ?? "");
  const plan = date && days ? noticePlan(date, Number(days), now) : null;
  const [kind, setKind] = useState<ClaimKind>("fee_waiver");
  const [f, setF] = useState<Record<string, string>>({});
  const claim = buildClaim({ kind, company: f.company ?? "", sender: s.user.name, currency: s.settings.currency, today: now, ...f });
  const input = (key: string, name: string) => <Field label={name} htmlFor={`cl-${key}`}><input id={`cl-${key}`} className={fieldClass} value={f[key] ?? ""} onChange={(e) => setF({ ...f, [key]: e.target.value })} /></Field>;
  return (
    <>
      <Disclosure title="Cancel or keep: playbook" subtitle="Notice dates, letters and replies for retention calls">
        {!vendor ? <p className="text-sm">Add a bill first.</p> : <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Company" htmlFor="pb-v"><select id="pb-v" className={fieldClass} value={vendor.id} onChange={(e) => { setVendor(e.target.value); setRenewal(""); setNotice(""); }}>{s.vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
            <Field label="Renewal date" htmlFor="pb-r"><input id="pb-r" type="date" className={fieldClass} value={date} onChange={(e) => setRenewal(e.target.value)} /></Field>
            <Field label="Notice period (days)" htmlFor="pb-n"><input id="pb-n" inputMode="numeric" className={fieldClass} value={days} onChange={(e) => setNotice(e.target.value)} /></Field>
          </div>
          <p role="status" className="mt-2 text-sm font-semibold">{plan ? (plan.late ? `The send-by date (${fmtDate(plan.sendBy)}) has passed. Ask for the earliest end date.` : `Send by ${fmtDate(plan.sendBy)} (${plan.daysLeft} days, includes 2 for delivery).`) : "Enter both to get a send-by date."}</p>
          <Draft label="Cancellation letter" text={cancelLetter(vendor.name, s.user.name, now)} />
          <Draft label="Direct debit withdrawal" text={sepaRevocation(vendor.name, s.user.name, now)} />
          <dl className="mt-4 divide-y divide-line text-sm">{BATTLE_CARDS.map((c) => <div key={c.they} className="py-2"><dt className="text-muted-foreground">They: {c.they}</dt><dd className="mt-1 font-medium">You: {c.you}</dd></div>)}</dl>
        </>}
      </Disclosure>
      <Disclosure title="Claim money back" subtitle="Fee waivers, outage credits, price drops">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Claim type" htmlFor="cl-kind"><select id="cl-kind" className={fieldClass} value={kind} onChange={(e) => setKind(e.target.value as ClaimKind)}>{Object.entries(CLAIM_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          {input("company", "Company name")}{input("when", "Date (optional)")}
          {kind === "fee_waiver" && input("amount", "Fee")}
          {kind === "outage" && <>{input("monthly", "Monthly price")}{input("hours", "Hours without service")}</>}
          {kind === "price_adjustment" && <>{input("paid", "What you paid")}{input("now", "Price now")}</>}
        </div>
        {"error" in claim ? <p role="status" className="mt-2 text-sm text-muted-foreground">{claim.error}</p> : <Draft label="Claim draft" text={claim.text} />}
      </Disclosure>
    </>
  );
}
