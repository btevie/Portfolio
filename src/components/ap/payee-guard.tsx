"use client";
import { useMemo, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { actions } from "@/lib/data/store";
import { checkPayeeDrift, readPayDetails, suggestBaseline } from "@/lib/ap/payee-drift";
import { isRemittanceHeld, remittanceScan } from "@/lib/ap/remittance-alerts";
import { today } from "@/lib/data/selectors";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import type { AppState, PayDetails, PayMethod, Vendor } from "@/lib/types";
import { Button, Card, Pill, SectionHeader, fieldClass } from "@/components/ui";

const METHODS: { value: PayMethod | ""; label: string }[] = [{ value: "", label: "Not set" }, { value: "bank_transfer", label: "Bank transfer" }, { value: "direct_debit", label: "Direct debit" }, { value: "card", label: "Card" }, { value: "cheque", label: "Cheque" }, { value: "mobile_wallet", label: "Mobile wallet or QR" }, { value: "other", label: "Other" }];
const maskIban = (i: string) => `${i.slice(0, 4)} … ${i.slice(-4)}`;

/** The vendor's confirmed payment route, and how each recent bill compares with it. */
export function PayeeGuard({ vendor, state }: { vendor: Vendor; state: AppState }) {
  const base = state.ap?.payeeBaselines?.[vendor.id];
  const bills = useMemo(() => state.invoices.filter((i) => i.vendorId === vendor.id && !i.isCredit).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt).slice(0, 8), [state.invoices, vendor.id]);
  const drift = useMemo(() => remittanceScan(bills, state.vendors, state.ap), [bills, state.vendors, state.ap]);
  const [edit, setEdit] = useState(false);
  const [f, setF] = useState<PayDetails>({});
  const [msg, setMsg] = useState("");
  const suggestion = useMemo(() => (base ? null : suggestBaseline(state.invoices, vendor.id, today())), [base, state.invoices, vendor.id]);

  function open() { setF({ iban: base?.iban ?? "", accountSuffix: base?.accountSuffix ?? "", method: base?.method, payee: base?.payee ?? "" }); setEdit(true); setMsg(""); }
  function save(e: React.FormEvent) {
    e.preventDefault();
    const r = actions.setPayeeBaseline(vendor.id, f);
    if (!r.ok) { setMsg(r.error); return; }
    setEdit(false); setMsg(f.iban?.trim() || f.accountSuffix?.trim() || f.payee?.trim() || f.method ? "Confirmed payment details saved. New bills are compared with them." : "Confirmed payment details cleared.");
  }
  const held = bills.filter((b) => isRemittanceHeld(drift[b.id]));

  return (
    <Card data-testid="payee-guard">
      <SectionHeader title="Payment details" description="Where this vendor really wants to be paid, confirmed by you (a call, a contract). Every new bill is compared with it, and a change holds the bill until you have checked it with the vendor." action={<Button size="sm" onClick={open}>{base ? "Edit" : "Set up"}</Button>} />
      <div className="space-y-3 px-4 py-4 sm:px-6">
        {held.length > 0 && <p role="alert" className="flex items-start gap-2 rounded-lg bg-bad-bg px-3 py-2 text-sm font-medium text-bad ring-1 ring-bad-line"><ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />{held.length} bill{held.length === 1 ? "" : "s"} from {vendor.name} {held.length === 1 ? "shows" : "show"} payment details that differ. Do not pay {held.length === 1 ? "it" : "them"} until checked.</p>}
        {base ? (
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            {base.iban && <div><dt className="text-xs text-muted-foreground">Account</dt><dd className="num font-medium">{maskIban(base.iban)}</dd></div>}
            {!base.iban && base.accountSuffix && <div><dt className="text-xs text-muted-foreground">Account ending</dt><dd className="num font-medium">…{base.accountSuffix}</dd></div>}
            {base.method && <div><dt className="text-xs text-muted-foreground">Method</dt><dd className="font-medium">{METHODS.find((m) => m.value === base.method)?.label}</dd></div>}
            {base.payee && <div><dt className="text-xs text-muted-foreground">Payee</dt><dd className="font-medium">{base.payee}</dd></div>}
            <div><dt className="text-xs text-muted-foreground">Confirmed</dt><dd className="font-medium">{fmtDate(base.confirmedOn)}</dd></div>
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">No confirmed payment details yet. Bills are still checked for an invalid account number and a look-alike payee name.{suggestion && <> From your paid bills, the usual account is {suggestion.iban ? maskIban(suggestion.iban) : `…${suggestion.accountSuffix}`}. <button type="button" className="font-medium text-primary underline" onClick={() => { const r = actions.setPayeeBaseline(vendor.id, suggestion); setMsg(r.ok ? "Saved from your paid bills. Check it is right." : r.error); }}>Confirm these</button></>}</p>
        )}
        {msg && <p role="status" className="text-xs text-muted-foreground">{msg}</p>}
        {edit && (
          <form onSubmit={save} className="grid gap-3 rounded-lg bg-muted/60 p-3 sm:grid-cols-2" aria-label="Confirmed payment details">
            <label className="text-xs">IBAN<input className={cn(fieldClass, "mt-1")} value={f.iban ?? ""} onChange={(e) => setF({ ...f, iban: e.target.value })} autoComplete="off" spellCheck={false} /></label>
            <label className="text-xs">Or account ending (last digits)<input inputMode="numeric" className={cn(fieldClass, "mt-1")} value={f.accountSuffix ?? ""} onChange={(e) => setF({ ...f, accountSuffix: e.target.value })} disabled={!!f.iban?.trim()} /></label>
            <label className="text-xs">Payment method<select className={cn(fieldClass, "mt-1")} value={f.method ?? ""} onChange={(e) => setF({ ...f, method: (e.target.value || undefined) as PayMethod | undefined })}>{METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></label>
            <label className="text-xs">Payee (legal name)<input className={cn(fieldClass, "mt-1")} value={f.payee ?? ""} onChange={(e) => setF({ ...f, payee: e.target.value })} maxLength={80} /></label>
            <div className="flex gap-2 sm:col-span-2"><Button type="submit" variant="primary" size="md">Save as confirmed</Button><Button type="button" onClick={() => setEdit(false)}>Cancel</Button></div>
          </form>
        )}
        <ul className="divide-y divide-border/60 text-sm">
          {bills.map((b) => {
            const r = drift[b.id], d = readPayDetails(b), res = r?.drift ?? checkPayeeDrift(b, base, vendor.name);
            const held = isRemittanceHeld(r);
            const notes = (r?.alerts ?? []).filter((a) => !a.field || !res.diffs.some((x) => x.field === a.field)).map((a) => a.message);
            return (
              <li key={b.id} className="space-y-1.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span><span className="num font-medium">{b.number}</span> <span className="text-xs text-muted-foreground">{fmtDate(b.date)}</span></span>
                  {held ? <Pill tone="bad">Hold: details differ</Pill> : res.status === "drift" ? <Pill tone="ok">Checked with vendor</Pill> : res.status === "match" ? <Pill tone="ok"><ShieldCheck className="size-3" aria-hidden />Matches</Pill> : <Pill>{res.status === "no_baseline" ? "No baseline" : "No details on bill"}</Pill>}
                </div>
                <p className="num text-xs text-muted-foreground">{d.iban ? maskIban(d.iban) : d.accountSuffix ? `…${d.accountSuffix}` : "no account on the bill"}{d.payee ? ` · ${d.payee}` : ""}{d.method ? ` · ${METHODS.find((m) => m.value === d.method)?.label}` : ""}</p>
                {res.diffs.map((x) => <p key={x.field + x.actual} className="text-xs text-bad">{x.field === "iban" || x.field === "accountSuffix" ? "Account" : x.field === "method" ? "Method" : "Payee"}: expected {x.expected}, bill says {x.actual}. {x.note}</p>)}
                {notes.map((n) => <p key={n} className="text-xs text-bad">{n}</p>)}
                <div className="flex flex-wrap gap-3 text-xs">
                  {held && <button type="button" className="font-medium text-primary hover:underline" onClick={() => actions.verifyPayee(b.id)}>I checked these with the vendor</button>}
                  {!base && (d.iban || d.accountSuffix) && <button type="button" className="font-medium text-primary hover:underline" onClick={() => { if (!actions.baselineFromBill(b.id)) setMsg("Review this vendor's changed payment details first (Forensic review)."); }}>Use this bill as the confirmed details</button>}
                  <TypedDetails invoiceId={b.id} current={b.payDetails} />
                </div>
              </li>
            );
          })}
          {!bills.length && <li className="py-2 text-muted-foreground">No bills yet.</li>}
        </ul>
      </div>
    </Card>
  );
}

function TypedDetails({ invoiceId, current }: { invoiceId: string; current?: PayDetails }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<PayDetails>({});
  if (!open) return <button type="button" className="font-medium text-primary hover:underline" onClick={() => { setF({ iban: current?.iban ?? "", payee: current?.payee ?? "", method: current?.method, reference: current?.reference ?? "" }); setOpen(true); }}>{current ? "Edit details I typed" : "Type the details from the bill"}</button>;
  return (
    <form className="flex w-full flex-wrap items-end gap-2" aria-label="Payment details on this bill" onSubmit={(e) => { e.preventDefault(); actions.setPayDetails(invoiceId, f); setOpen(false); }}>
      <input aria-label="IBAN on the bill" placeholder="IBAN" className={cn(fieldClass, "h-9 w-56")} value={f.iban ?? ""} onChange={(e) => setF({ ...f, iban: e.target.value })} spellCheck={false} />
      <input aria-label="Payee on the bill" placeholder="Payee" className={cn(fieldClass, "h-9 w-44")} value={f.payee ?? ""} onChange={(e) => setF({ ...f, payee: e.target.value })} maxLength={80} />
      <input aria-label="Payment reference on the bill" placeholder="Payment reference" className={cn(fieldClass, "h-9 w-48")} value={f.reference ?? ""} onChange={(e) => setF({ ...f, reference: e.target.value })} maxLength={60} spellCheck={false} />
      <select aria-label="Payment method on the bill" className={cn(fieldClass, "h-9 w-36")} value={f.method ?? ""} onChange={(e) => setF({ ...f, method: (e.target.value || undefined) as PayMethod | undefined })}>{METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select>
      <Button type="submit" size="sm">Save</Button><Button type="button" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
      {current && <Button type="button" size="sm" onClick={() => { actions.setPayDetails(invoiceId, null); setOpen(false); }}>Remove</Button>}
    </form>
  );
}
