"use client";
import { useState } from "react";
import { Check, ClipboardCopy, ShieldAlert, ShieldCheck } from "lucide-react";
import { copySensitive } from "@/lib/clipboard";
import { triggerHaptic } from "@/lib/haptics";
import { verifyInvoiceIntegrity } from "@/lib/invoice-integrity";
import type { Invoice } from "@/lib/types";

export function IntegritySeal({ invoice }: { invoice: Invoice }) {
  const [copied, setCopied] = useState(false);
  const verified = verifyInvoiceIntegrity(invoice);
  if (verified === null) return <p className="mt-4 border-t border-line pt-3 text-xs text-muted-foreground">This older bill has no seal, and that is fine. New bills are sealed automatically when saved.</p>;
  return (
    <div className="mt-4 border-t border-line pt-3" data-testid="integrity-seal">
      <p className="flex items-center gap-2 text-sm font-medium">{verified ? <ShieldCheck className="size-4 text-ok" aria-hidden /> : <ShieldAlert className="size-4 text-warn" aria-hidden />}{verified ? "Sealed and unchanged since you saved it" : "This bill has changed since it was first saved"}</p>
      <p className="mt-1 text-xs text-muted-foreground">Captured on this device at {invoice.integrity!.ingestedAt.slice(0, 19).replace("T", " ")} UTC. Kept on this device only. It shows the numbers have not changed; it is not a signature or certified timestamp.</p>
      <div className="mt-1 flex items-start gap-2"><code className="num min-w-0 break-all text-[11px] text-muted-foreground">SHA-256 · {invoice.integrity!.payloadSha256}</code><button type="button" className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-muted" aria-label="Copy SHA-256 integrity hash" onClick={() => { void copySensitive(invoice.integrity!.payloadSha256).then(() => { setCopied(true); triggerHaptic("light"); }, () => setCopied(false)); }}><ClipboardCopy className="size-3.5" aria-hidden /></button>{copied && <span className="sr-only" role="status">Hash copied</span>}<Check className={copied ? "mt-1 size-3.5 text-ok" : "hidden"} aria-hidden />
      </div>
    </div>
  );
}
