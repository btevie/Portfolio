"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { isMedicalPack } from "@/lib/pack-privacy";
import type { DirectoryEntry } from "@/lib/vendor-directory";

/** Asks our server for a vendor's dispute address, only when pressed. Not offered for anything medical: the name alone would say too much. */
export function VendorContact({ vendorName, medical, onUseEmail }: { vendorName: string; medical: boolean; onUseEmail?: (email: string) => void }) {
  const [found, setFound] = useState<DirectoryEntry | null>(null);
  const [msg, setMsg] = useState("");
  if (isMedicalPack(medical, vendorName)) return null;
  async function look() {
    setMsg("Looking…"); setFound(null);
    try {
      const res = await fetch("/api/vendor-directory", { method: "POST", headers: { "content-type": "application/json", "x-overbill-csrf": "1" }, body: JSON.stringify({ name: vendorName }) });
      const body = (await res.json()) as { entry?: DirectoryEntry | null; error?: string };
      if (!res.ok) { setMsg(body.error ?? "The lookup did not work."); return; }
      setFound(body.entry ?? null);
      setMsg(body.entry ? "" : "We have no checked address for this vendor yet. It is usually printed on the bill.");
    } catch { setMsg("Could not reach the server."); }
  }
  return (
    <div className="text-sm" data-testid="vendor-contact">
      <Button size="sm" onClick={() => void look()}>Look up their dispute address</Button>
      <p className="mt-1 text-xs text-muted-foreground">Sends only the vendor name to our server.</p>
      <p role="status" className="mt-1 text-xs text-muted-foreground">{msg}</p>
      {found && (
        <div className="mt-1 space-y-1">
          {found.disputeEmail && <p className="break-all">{found.disputeEmail}{onUseEmail && <> <button type="button" className="min-h-9 cursor-pointer font-medium text-primary hover:underline" onClick={() => onUseEmail(found.disputeEmail!)}>Use this address</button></>}</p>}
          {found.cancelUrl && <p><a href={found.cancelUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline">How to cancel</a></p>}
          {found.note && <p>{found.note}</p>}
          <p className="text-xs text-muted-foreground"><a href={found.sourceUrl} target="_blank" rel="noopener noreferrer" className="underline">Source</a>, checked {fmtDate(found.lastChecked)}</p>
        </div>
      )}
    </div>
  );
}
