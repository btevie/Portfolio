"use client";
import { useState } from "react";
import { D } from "@/lib/audit/money";
import { useAppState } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { checkProof, makeProof, type PrivateKey, type SharedProof } from "@/lib/odds/attestation";
import { Button, fieldClass } from "@/components/ui";
import type { RecoveryRecord } from "@/lib/types";

/** Share a few facts about a case without the bill; the rest is committed, not shown. */
export function ShareProof({ r }: { r: RecoveryRecord }) {
  const { invoices } = useAppState();
  const inv = invoices.find((i) => i.id === r.invoiceId);
  const prev = inv && invoices.filter((i) => i.vendorId === inv.vendorId && i.currency === inv.currency && !i.isCredit && !i.voided && i.date < inv.date).sort((a, b) => b.date.localeCompare(a.date))[0];
  const [amount, setAmount] = useState(false);
  const [msg, setMsg] = useState("");
  if (!inv) return null;
  const change = prev && D(prev.total).gt(0) ? `${D(inv.total).minus(D(prev.total)).div(D(prev.total)).times(100).toFixed(1)}%` : null;

  async function make() {
    const { proof, key } = await makeProof(
      { vendor: r.vendorName, billMonth: inv!.date.slice(0, 7), currency: r.currency, ...(change ? { totalChangeFromPreviousBill: change } : {}), ...(amount ? { amountDisputed: r.amount } : {}) },
      { billNumber: inv!.number, billDate: inv!.date, billTotal: inv!.total, ...(prev ? { previousBillTotal: prev.total } : {}), ...(amount ? {} : { amountDisputed: r.amount }), lines: inv!.lineItems.map((l) => `${l.description} = ${l.total}`).join("\n") },
    );
    downloadBlob(JSON.stringify(proof, null, 2), "proof-to-share.json", "application/json");
    downloadBlob(JSON.stringify(key, null, 2), "proof-key-keep-private.json", "application/json");
    setMsg("Two files saved. Share only proof-to-share.json. The key file reveals everything that was hidden.");
  }

  async function check(files: FileList | null) {
    try {
      const parsed = await Promise.all(Array.from(files ?? [], async (f) => JSON.parse(await f.text()) as Record<string, unknown>));
      const proof = parsed.find((p) => p.kind === "overbill-selective-disclosure") as SharedProof | undefined;
      if (!proof) { setMsg("Choose a proof-to-share.json file, with its key if you have it."); return; }
      const res = await checkProof(proof, parsed.find((p) => "fields" in p) as PrivateKey | undefined);
      setMsg(!res.intact ? "The shared file has been changed." : res.mismatches.length ? `Does not match: ${res.mismatches.join(", ")}.` : res.matches.length ? `Unchanged, and ${res.matches.length} hidden fields match the key.` : "The shared file is unchanged.");
    } catch { setMsg("Could not read those files."); }
  }

  return (
    <details className="rounded-xl border border-line bg-card px-3.5 py-2.5 text-sm">
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">Share proof without your bill</summary>
      <div className="space-y-2 pb-2">
        <p className="text-muted-foreground">Shows the vendor, the month{change ? ` and the change from the bill before (${change})` : ""}. No name, address, bank number, bill number or lines.</p>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={amount} onChange={(e) => setAmount(e.target.checked)} />Also show the disputed amount</label>
        <Button size="sm" onClick={() => void make()}>Save proof files</Button>
        <label className="block text-xs text-muted-foreground">Check a proof<input type="file" accept="application/json,.json" multiple className={fieldClass} onChange={(e) => void check(e.target.files)} /></label>
        <p role="status" className="text-xs">{msg}</p>
        <p className="text-xs text-muted-foreground">This is your own statement, not proof that the bill is genuine. It only lets someone confirm later that hidden details you hand over were not changed.</p>
      </div>
    </details>
  );
}
