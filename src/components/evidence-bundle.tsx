"use client";
import { useState } from "react";
import { Download } from "lucide-react";
import { buildBundle, replayBundle } from "@/lib/audit/replay";
import { getSnapshotState } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { Button, Disclosure } from "@/components/ui";
import { MoreOptions } from "@/components/more-options";

export function EvidenceBundleCard({ invoiceId, number }: { invoiceId: string; number: string }) {
  const [status, setStatus] = useState("");
  async function run(download: boolean) {
    try {
      const state = getSnapshotState(), bundle = await buildBundle(state, invoiceId);
      if (!bundle) return;
      if (download) { downloadBlob(JSON.stringify(bundle, null, 2), `overbill-evidence-${number.replace(/[^a-z0-9-]/gi, "_") || "bill"}.json`, "application/json"); setStatus("Bundle downloaded."); return; }
      const r = await replayBundle(state, bundle);
      setStatus(r.reproduced ? `Re-run with current settings: the same ${bundle.findings.length} finding${bundle.findings.length === 1 ? "" : "s"} again.` : "The re-run gave a different result.");
    } catch { setStatus("This browser could not build the bundle."); }
  }
  return (
    <Disclosure className="mb-4" title="Audit replay and evidence" subtitle="Run the checks again, or export the figures, findings and timeline">
      <p className="text-sm text-muted-foreground">The file holds this vendor&apos;s bills, your settings, decisions and disputes. Check it before sharing.</p>
      <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="primary" onClick={() => run(true)}><Download className="size-3.5" aria-hidden />Download bundle</Button><MoreOptions label="Re-run instead"><Button size="sm" onClick={() => run(false)}>Re-run checks</Button></MoreOptions></div>
      <p role="status" className="mt-2 text-sm">{status}</p>
    </Disclosure>
  );
}
