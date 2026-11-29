"use client";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { needsHydration } from "@/lib/data/repository";
import { actions, hydrateStore } from "@/lib/data/store";
import { Button } from "@/components/ui";

const subscribe = () => () => {};

/** When the data has outgrown localStorage and lives in IndexedDB, wait for it to load before showing the app. Otherwise it renders nothing extra. */
export function StorageGate({ children }: { children: ReactNode }) {
  const waiting = useSyncExternalStore(subscribe, needsHydration, () => false);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState(false);
  const [msg, setMsg] = useState("");
  const retry = () => { setFailed(false); setMsg(""); hydrateStore().then(() => setDone(true), () => setFailed(true)); };
  async function restoreFile(f: File | undefined) {
    if (!f) return;
    try {
      if (f.size > 50_000_000 || !actions.restore(await f.text())) { setMsg("That file is not a readable Overbill backup."); return; }
      setFailed(false); setDone(true);
    } catch { setMsg("That file could not be read."); }
  }
  useEffect(() => { if (waiting) hydrateStore().then(() => setDone(true), () => setFailed(true)); }, [waiting]);
  if (failed) return (
    <main className="grid min-h-dvh place-items-center px-4 text-center" role="alert">
      <div className="max-w-sm space-y-4">
        <p className="text-sm">Your saved data could not be read from this browser’s database. Try again, or restore from a backup file right here.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="primary" onClick={retry}>Try again</Button>
          <label className="inline-flex h-10 cursor-pointer items-center rounded-lg border border-border bg-background px-3.5 text-sm font-medium hover:bg-muted">Restore from backup file<input type="file" accept="application/json,.json" aria-label="Choose backup file" className="sr-only" onChange={(e) => { void restoreFile(e.target.files?.[0]); e.target.value = ""; }} /></label>
        </div>
        {msg && <p className="text-sm text-bad">{msg}</p>}
      </div>
    </main>
  );
  return waiting && !done ? <main className="grid min-h-dvh place-items-center text-sm text-muted-foreground" aria-busy="true">Opening your data…</main> : <>{children}</>;
}
