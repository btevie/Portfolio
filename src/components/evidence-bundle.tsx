"use client";
import { useState } from "react";
import { Download } from "lucide-react";
import { buildBundle, buildScrubbedBundle, replayBundle } from "@/lib/audit/replay";
import { getSnapshotState } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { Button, Disclosure } from "@/components/ui";
import { MoreOptions } from "@/components/more-options";

export function EvidenceBundleCard({ invoiceId, number }: { invoiceId: string; number: string }) {
  const [status, setStatus] = useState("");
  const [hide, setHide] = useState(false);
  async function run(download: boolean) {
    try {
      const state = getSnapshotState();
      if (download && hide) {
        const copy = await buildScrubbedBundle(state, invoiceId);
        if (copy) { downloadBlob(JSON.stringify(copy, null, 2), "overbill-evidence-redacted.json", "application/json"); setStatus("Privacy copy downloaded."); }
        return;
      }
      const bundle = await buildBundle(state, invoiceId);
      if (!bundle) return;
      if (download) { downloadBlob(JSON.stringify(bundle, null, 2), `overbill-evidence-${number.replace(/[^a-z0-9-]/gi, "_") || "bill"}.json`, "application/json"); setStatus("Bundle downloaded."); return; }
      const r = await replayBundle(state, bundle);
      setStatus(r.engineChanged ? "The checks have been updated since this bundle was made." : r.reproduced ? `Re-run with current settings: the same ${bundle.findings.length} finding${bundle.findings.length === 1 ? "" : "s"} again.` : "The re-run gave a different result.");
    } catch { setStatus("This browser could not build the bundle."); }
  }
  return (
    <Disclosure className="mb-4" title="Audit replay and evidence" subtitle="Run the checks again, or export the figures, findings and timeline">
      <p className="text-sm text-muted-foreground">The full file holds this vendor&apos;s bills, your settings, decisions and disputes. The privacy copy holds only this bill and its findings, with personal details masked. Check either before sharing.</p>
      <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={hide} onChange={(e) => setHide(e.target.checked)} />Privacy copy: hide personal details</label>
      <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="primary" onClick={() => run(true)}><Download className="size-3.5" aria-hidden />Download bundle</Button><MoreOptions label="Re-run instead"><Button size="sm" onClick={() => run(false)}>Re-run checks</Button></MoreOptions></div>
      <p role="status" className="mt-2 text-sm">{status}</p>
    </Disclosure>
  );
}
