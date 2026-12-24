"use client";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { LockKeyhole } from "lucide-react";
import { subscribeLock, vaultEnabled } from "@/lib/data/vault-session";

/**
 * With server login on, invoices still live in this browser, where the server cannot protect them. So real bills are not shown
 * until the device lock, which encrypts them, is on. Settings stays open: that is where it is turned on and backups are made.
 */
/** True when real bills must stay hidden until the device lock is on. Anything that lists bills outside the page body asks this too. */
export function useLockNeeded(active: boolean) {
  const locked = useSyncExternalStore(subscribeLock, vaultEnabled, () => false);
  return active && !locked;
}

export function LockRequired({ active, children }: { active: boolean; children: React.ReactNode }) {
  const needed = useLockNeeded(active);
  if (!needed) return <>{children}</>;
  return (
    <div className="mx-auto max-w-md rounded-xl bg-card p-6 ring-1 ring-line" data-testid="lock-required">
      <LockKeyhole className="size-7 text-primary" aria-hidden />
      <h1 className="mt-3 text-xl font-semibold tracking-tight">Turn on the lock first</h1>
      <p className="mt-1 text-sm text-muted-foreground">Your bills are saved in this browser, not on the server. Signing in does not encrypt them; the device lock does.</p>
      <Link href="/settings?tab=privacy" className="mt-4 inline-flex min-h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground">Open lock settings</Link>
    </div>
  );
}
