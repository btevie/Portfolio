"use client";
import { useState } from "react";
import { auditAll } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { contribution, MIN_BILLS_PER_CELL } from "@/lib/econ/index-report";
import { Button, Disclosure } from "@/components/ui";

export function IndexExport() {
  const state = useAppState();
  const [agree, setAgree] = useState(false), [note, setNote] = useState("");
  function save() {
    const file = contribution(state, auditAll(state));
    if (!file.cells.length) { setNote(`Nothing to export yet: a sector needs at least ${MIN_BILLS_PER_CELL} of your own bills in one quarter.`); return; }
    downloadBlob(JSON.stringify(file, null, 2), "overbill-error-counts.json", "application/json");
    setNote("Downloaded. Open it to see everything it contains. Nothing was sent.");
  }
  return (
    <Disclosure className="mb-4" title="Share error counts for research" subtitle="Optional. A file of counts you can give to a study.">
      <div className="space-y-3 px-5 py-4 text-sm">
        <p className="text-muted-foreground">Counts of bills checked and flagged, by quarter and type of vendor. No names, amounts, bill numbers or medical bills. Small groups are left out.</p>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={agree} onChange={(e) => { setAgree(e.target.checked); setNote(""); }} />I want to make a file I may share for research.</label>
        <Button disabled={!agree} onClick={save}>Download counts</Button>
        {note && <p role="status" className="text-xs text-muted-foreground">{note}</p>}
      </div>
    </Disclosure>
  );
}
