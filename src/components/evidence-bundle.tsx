"use client";
import { useState } from "react";
import { Download } from "lucide-react";
import { buildBundle, buildScrubbedBundle, checkSavedFile, savedCheckText, SAVED_FILE_LIMIT } from "@/lib/audit/replay";
import { getSnapshotState } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { Button, Disclosure, buttonClass } from "@/components/ui";
import { cn } from "@/lib/cn";

export function EvidenceBundleCard({ invoiceId, number }: { invoiceId: string; number: string }) {
  const [status, setStatus] = useState("");
  const [hide, setHide] = useState(false);
  async function run() {
    try {
      const state = getSnapshotState();
      if (hide) {
        const copy = await buildScrubbedBundle(state, invoiceId);
        if (copy) { downloadBlob(JSON.stringify(copy, null, 2), "overbill-evidence-redacted.json", "application/json"); setStatus("Privacy copy downloaded."); }
        return;
      }
      const bundle = await buildBundle(state, invoiceId);
      if (!bundle) return;
      downloadBlob(JSON.stringify(bundle, null, 2), `overbill-evidence-${number.replace(/[^a-z0-9-]/gi, "_") || "bill"}.json`, "application/json");
      setStatus("Bundle downloaded.");
    } catch { setStatus("This browser could not build the bundle."); }
  }
  async function check(file: File | undefined) {
    if (!file) return;
    setStatus("Checking the file…");
    try {
      const state = getSnapshotState();
      const r = await checkSavedFile(state, file.size > SAVED_FILE_LIMIT ? " ".repeat(SAVED_FILE_LIMIT + 1) : await file.text());
      const other = r.ok && r.invoiceId !== invoiceId ? "This file is for a different bill. " : "";
      setStatus(other + savedCheckText(r));
    } catch { setStatus("That file could not be read."); }
  }
  return (
    <Disclosure className="mb-4" title="Evidence file" subtitle="Export the figures, findings and timeline, or test a file you saved earlier">
      <p className="text-sm text-muted-foreground">The full file holds this vendor&apos;s bills, your settings, decisions and disputes. The privacy copy holds only this bill and its findings, with personal details masked. Check either before sharing.</p>
      <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={hide} onChange={(e) => setHide(e.target.checked)} />Privacy copy: hide personal details</label>
      <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="primary" onClick={() => void run()}><Download className="size-3.5" aria-hidden />Download bundle</Button><label className={cn(buttonClass("secondary", "sm"), "cursor-pointer focus-within:ring-2 focus-within:ring-ring pointer-coarse:min-h-11")}>Check a saved file<input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => { void check(e.target.files?.[0]); e.target.value = ""; }} /></label></div>
      <p role="status" className="mt-2 text-sm">{status}</p>
    </Disclosure>
  );
}
