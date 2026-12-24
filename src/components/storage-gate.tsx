"use client";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { corruptStored, damagedData, needsHydration, safeReset } from "@/lib/data/repository";
import { downloadBlob } from "@/lib/download";
import { mirrorLoad } from "@/lib/data/idb-mirror";
import { openBackup } from "@/lib/open-backup";
import { parseStoredState } from "@/lib/data/validate-state";
import { salvageTruncated, type Salvage } from "@/lib/data/salvage";
import { CORRUPT_KEY } from "@/lib/data/snapshot";
import { listRolling } from "@/lib/data/rolling-snapshots";
import { actions, hydrateStore } from "@/lib/data/store";
import { Button } from "@/components/ui";

const subscribe = () => () => {};

const downloadDamaged = () => { const raw = damagedData(); if (raw) downloadBlob(raw, "overbill-damaged-data.json", "application/json"); };

/** Saved data that cannot be read: nothing is replaced until the person chooses. */
function RecoveryScreen() {
  const [msg, setMsg] = useState("");
  const [sure, setSure] = useState(false);
  const [good, setGood] = useState<string | null>(null);
  const [cut] = useState<Salvage | null>(() => { const raw = damagedData(); return raw ? salvageTruncated(raw) : null; });
  useEffect(() => {
    let live = true;
    void (async () => {
      const copies = [await mirrorLoad().catch(() => null), ...listRolling().map((s) => s.raw)];
      const found = copies.find((c) => c && parseStoredState(c));
      if (live && found) setGood(found);
    })();
    return () => { live = false; };
  }, []);
  const restoreRaw = async (raw: string) => {
    const backup = openBackup(raw);
    if (!backup) { setMsg("That file is not a readable Overbill backup."); return; }
    try { window.localStorage.setItem("overbill:v1", backup.state); } catch { setMsg("The browser would not save it. Free some space and try again."); return; }
    try { await backup.applySideStores(); } catch { setMsg("Your bills are back, but subscriptions, money or evidence from that file could not all be restored. Try again, or reload to carry on."); return; }
    window.location.reload();
  };
  const recover = (c: Salvage) => {
    let kept = false;
    try { kept = window.localStorage.getItem(CORRUPT_KEY) === damagedData(); } catch { /* storage blocked */ }
    if (!kept) { setMsg("Download the damaged data first, so nothing is lost, then try again."); return; }
    void restoreRaw(c.json);
  };
  return (
    <main className="grid min-h-dvh place-items-center px-4">
      <div role="alert" className="w-full max-w-md space-y-4 rounded-xl bg-card p-6 ring-1 ring-border">
        <h1 className="text-xl font-semibold">Your saved data is damaged</h1>
        <p className="text-sm text-muted-foreground">Overbill could not read what is saved in this browser. Nothing has been deleted. Download a copy first, then restore or start again.</p>
        <div className="grid gap-2">
          <Button variant="primary" onClick={downloadDamaged}>Download the damaged data</Button>
          {good && <Button onClick={() => void restoreRaw(good)}>Restore the last readable copy</Button>}
          {cut && <Button onClick={() => recover(cut)}>{`Recover the ${cut.state.invoices.length} bill${cut.state.invoices.length === 1 ? "" : "s"} that can be read`}</Button>}
          {cut && cut.lost.length > 0 && <p className="text-xs text-muted-foreground">The save was cut off. Not recoverable: {cut.lost.join(", ")}. The damaged copy stays in this browser.</p>}
          <label className="inline-flex h-10 cursor-pointer items-center justify-center rounded-lg border border-border px-3.5 text-sm font-medium hover:bg-muted focus-within:ring-2 focus-within:ring-ring">Restore from backup file<input type="file" accept="application/json,.json" aria-label="Choose backup file" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(restoreRaw, () => setMsg("That file could not be read.")); e.target.value = ""; }} /></label>
          <Button variant="danger" onClick={() => { if (!sure) { setSure(true); return; } safeReset(); window.location.reload(); }}>{sure ? "Press again to start fresh" : "Start fresh"}</Button>
        </div>
        {msg && <p className="text-sm text-bad">{msg}</p>}
      </div>
    </main>
  );
}

/** When the data has outgrown localStorage and lives in IndexedDB, wait for it to load before showing the app. Otherwise it renders nothing extra. */
export function StorageGate({ children }: { children: ReactNode }) {
  const waiting = useSyncExternalStore(subscribe, needsHydration, () => false);
  const corrupt = useSyncExternalStore(subscribe, corruptStored, () => null);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState(false);
  const [msg, setMsg] = useState("");
  const retry = () => { setFailed(false); setMsg(""); hydrateStore().then(() => setDone(true), () => setFailed(true)); };
  async function restoreFile(f: File | undefined) {
    if (!f) return;
    try {
      const text = f.size > 50_000_000 ? "" : await f.text();
      const backup = openBackup(text);
      if (!backup) { setMsg("That file is not a readable Overbill backup."); return; }
      safeReset(); // the unread large copy would otherwise block saving, and the restore would be lost on reload
      actions.restore(backup.state);
      await backup.applySideStores().catch(() => {});
      setFailed(false); setDone(true);
    } catch { setMsg("That file could not be read."); }
  }
  useEffect(() => { if (waiting) hydrateStore().then(() => setDone(true), () => setFailed(true)); }, [waiting]);
  if (corrupt !== null && !waiting) return <RecoveryScreen />;
  if (failed) return (
    <main className="grid min-h-dvh place-items-center px-4 text-center" role="alert">
      <div className="max-w-sm space-y-4">
        <p className="text-sm">Your saved data could not be read from this browser’s database. Try again, or restore from a backup file right here.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="primary" onClick={retry}>Try again</Button>
          {damagedData() !== null && <Button onClick={downloadDamaged}>Download the damaged data</Button>}
          <label className="inline-flex h-10 cursor-pointer items-center rounded-lg border border-border bg-background px-3.5 text-sm font-medium hover:bg-muted">Restore from backup file<input type="file" accept="application/json,.json" aria-label="Choose backup file" className="sr-only" onChange={(e) => { void restoreFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
        </div>
        {msg && <p className="text-sm text-bad">{msg}</p>}
      </div>
    </main>
  );
  return waiting && !done ? <main className="grid min-h-dvh place-items-center text-sm text-muted-foreground" aria-busy="true">Opening your data…</main> : <>{children}</>;
}
