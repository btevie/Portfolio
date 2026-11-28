"use client";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { needsHydration } from "@/lib/data/repository";
import { hydrateStore } from "@/lib/data/store";

const subscribe = () => () => {};

/** When the data has outgrown localStorage and lives in IndexedDB, wait for it to load before showing the app. Otherwise it renders nothing extra. */
export function StorageGate({ children }: { children: ReactNode }) {
  const waiting = useSyncExternalStore(subscribe, needsHydration, () => false);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => { if (waiting) hydrateStore().then(() => setDone(true), () => setFailed(true)); }, [waiting]);
  if (failed) return <main className="grid min-h-dvh place-items-center px-4 text-center" role="alert"><p className="max-w-sm text-sm">Your saved data could not be read from this browser&apos;s database. Reload the page. If this keeps happening, restore from a backup file.</p></main>;
  return waiting && !done ? <main className="grid min-h-dvh place-items-center text-sm text-muted-foreground" aria-busy="true">Opening your data…</main> : <>{children}</>;
}
