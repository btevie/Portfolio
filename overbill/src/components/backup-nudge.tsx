"use client";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { ShieldAlert, X } from "lucide-react";
import { useBackupAge } from "@/lib/backup";
import { useAppState } from "@/lib/data/store";
import { isSimulated } from "@/lib/evidence";
import { cn } from "@/lib/cn";
import type { AppState } from "@/lib/types";

const DISMISS = "overbill:backup-nudge-dismissed";
const STALE_DAYS = 14;
const EVENT = "overbill:nudge-dismissed";

// One shared flag per browser session, so dismissing either the top-bar or the mobile pill hides both.
const subscribe = (cb: () => void) => { window.addEventListener(EVENT, cb); return () => window.removeEventListener(EVENT, cb); };
const dismissed = () => { if (memoryDismissed) return true; try { return sessionStorage.getItem(DISMISS) === "1"; } catch { return false; } };
let memoryDismissed = false; // used only when sessionStorage is blocked
function dismiss() {
  memoryDismissed = true;
  try { sessionStorage.setItem(DISMISS, "1"); } catch { /* session storage blocked: the in-memory flag still hides it */ }
  window.dispatchEvent(new Event(EVENT));
}

/** How many real (not demo, not simulated) bills are stored, and whether a dispute is live. The nudge only appears once there is something worth losing. */
export function backupNudgeFacts(state: AppState) {
  const bills = state.invoices.filter((i) => i.source === "upload" && !i.isCredit && !isSimulated(i)).length;
  const dispute = state.recovery.some((r) => r.source !== "demo" && (r.status === "disputed" || r.status === "vendor_responded"));
  return { bills, dispute, show: bills >= 1 || dispute };
}

/** A quiet pill that reminds people their data lives only in this browser. Gone after a recent backup, or when dismissed for the session. */
export function BackupNudge({ className }: { className?: string }) {
  const state = useAppState();
  const age = useBackupAge();
  const hidden = useSyncExternalStore(subscribe, dismissed, () => true);
  const { bills, dispute, show } = backupNudgeFacts(state);
  if (hidden || age === undefined || !show || (age !== null && age < STALE_DAYS)) return null;
  const text = bills >= 1 ? `${bills} bill${bills === 1 ? "" : "s"} saved locally` : "Dispute evidence saved locally";
  return (
    <div className={cn("flex items-center gap-1 rounded-full border border-warn-line bg-warn-bg pr-1 text-xs text-warn", className)} data-testid="backup-nudge">
      <Link href="/data" className="inline-flex min-h-9 min-w-0 items-center gap-1.5 rounded-full pl-3 font-medium hover:underline">
        <ShieldAlert className="size-3.5 shrink-0" aria-hidden /><span className="truncate"><span className="max-sm:hidden lg:max-xl:hidden">{text}. </span><span className="lg:max-xl:hidden">{dispute && bills < 1 ? "Download an encrypted backup" : "Download encrypted backup"}</span><span className="hidden lg:max-xl:inline">Back up</span></span>
      </Link>
      <button type="button" aria-label="Dismiss backup reminder" onClick={dismiss} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-warn/10"><X className="size-3.5" aria-hidden /></button>
    </div>
  );
}
