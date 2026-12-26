"use client";
import { useState } from "react";
import { fieldClass } from "@/components/ui";
import { readPayDetails } from "@/lib/ap/payee-drift";
import { formatMoney } from "@/lib/audit/money";
import { creditPosition } from "@/lib/credits";
import { useAppState } from "@/lib/data/store";
import { epcText } from "@/lib/epc-qr";
import { ibanChangedVsHistory, isValidIban, normalizeIban } from "@/lib/iban-guard";
import { qrDataUrl } from "@/lib/phone-link/qr";
import type { Invoice } from "@/lib/types";

/** A code a European banking app can scan to fill in the transfer. Shown only on a checked, unpaid euro bill. Overbill moves no money. */
export function PayQr({ inv }: { inv: Invoice }) {
  const state = useAppState();
  const invoices = state.invoices;
  const [show, setShow] = useState(false);
  const [typed, setTyped] = useState("");
  const d = readPayDetails(inv);
  if (inv.currency !== "EUR") return null;
  // The code asks for the full total, so none is offered once a part payment or a credit has changed what is owed.
  if (inv.paidAmount || invoices.some((c) => { if (!c.isCredit || c.voided) return false; const p = creditPosition(state, c); return p.related?.id === inv.id || p.live.some((e) => e.invoiceId === inv.id); })) return null;
  // The bill's own account where it was read; otherwise the person types it from the bill. A typed one is not saved.
  const iban = d.iban ?? (isValidIban(typed) ? normalizeIban(typed) : "");
  const earlier = invoices.filter((i) => i.id !== inv.id && i.vendorId === inv.vendorId).map((i) => readPayDetails(i).iban ?? "").filter(Boolean);
  const changed = !!iban && ibanChangedVsHistory(iban, earlier).changed;
  const reference = inv.payDetails?.reference ?? d.reference ?? inv.number;
  const text = changed || !iban ? null : epcText({ name: d.payee ?? inv.vendorName, iban, amount: Number(inv.total), reference });
  return (
    <details className="open:w-full" data-testid="pay-qr" onToggle={(e) => setShow(e.currentTarget.open)}>
        <summary className="mx-auto flex min-h-9 w-fit cursor-pointer list-none items-center rounded-full border border-line px-3 text-xs font-medium text-muted-foreground hover:bg-muted pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">Scan to pay</summary>
        <div className="mt-2 rounded-xl bg-muted/60 p-3">
        {!d.iban && <label className="block pb-2 text-sm">IBAN on the bill<input className={`${fieldClass} mt-1`} autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} /></label>}
        {!d.iban && typed.length > 14 && !iban && <p className="pb-2 text-xs text-bad">That IBAN does not add up. Check it against the bill.</p>}
        {changed ? <p className="pb-2 text-sm text-bad">The account number differs from earlier bills from this sender, so no code is shown. Confirm the account with them through a contact you already had.</p>
          : show && text && <div className="space-y-2 pb-3 text-center text-sm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qrDataUrl(text)} alt="Payment QR code" width={160} height={160} className="mx-auto rounded-lg bg-white p-2" />
            <p><strong className="num">{formatMoney(inv.total, inv.currency)}</strong> to <span className="num break-all">{iban}</span></p>
            <p className="text-xs text-muted-foreground">Check the name, account and amount in your bank app.{earlier.length ? "" : " This is the first bill saved with this account: confirm it with the sender."} After paying, mark the bill as paid.</p>
          </div>}
        </div>
    </details>
  );
}
