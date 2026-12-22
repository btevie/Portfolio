"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { X } from "lucide-react";
import { BLIP_MS, SHORT_MS, STALE_MS, coldStart, dayChanged, onHide, onResume, workInFlight } from "@/lib/app-lifecycle";
import { flushSave, getSnapshotState } from "@/lib/data/store";
import { isIosBrowserTab, markSeen, storageLooksCleared } from "@/lib/eviction";
import { refreshSoon } from "@/lib/data/storage-health";
import { checkLowPower, watchBattery } from "@/lib/low-power";
import { checkoutPending, clearCheckoutNote, loadLicense } from "@/lib/license-store";
import { paywallOn } from "@/lib/license";
import { fetchSession } from "@/lib/server-auth";

const RELOAD_KEY = "overbill:resume-reload";
const CHUNK_ERROR = /ChunkLoadError|Loading chunk [\w-]+ failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;
const PUBLIC = new Set(["/", "/log-in", "/sign-up", "/how-it-works", "/methodology", "/privacy", "/terms", "/data", "/help", "/demo", "/phone", "/pricing"]);

/** At most one automatic reload every five minutes, so a page that cannot recover never turns into a loop. */
function reloadOnce(): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY));
    if (last && Date.now() - last < 5 * 60_000) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch { return false; /* the limit cannot be remembered, so no automatic reload: it could loop */ }
  flushSave(); // whatever was typed a moment ago is written before the page goes
  window.location.reload();
  return true;
}

/**
 * Everything that has to happen when the app comes back from being put away, and nothing that needs to happen while it stays open.
 * A phone call, the lock screen, another app, the system closing it for the night: the page cannot tell them apart, and the person
 * should not be able to either. Saved data is written on the way out (store.ts and the draft hook do that); this is the way back in.
 */
export function ResumeGuard() {
  const path = usePathname();
  const router = useRouter();
  const [pay, setPay] = useState(false);
  const [saved, setSaved] = useState<"cleared" | "install" | null>(null);
  const hasRealBills = () => getSnapshotState().invoices.some((i) => i.source === "upload");

  useEffect(() => {
    let updateReady = false;
    const afterAway = (away: number, cold: boolean, since: number) => {
      if (away < BLIP_MS) return; // a banner, a Control Centre pull: nothing happened
      refreshSoon(); // storage may have been cleaned up, or filled, while away
      void loadLicense(); // a key pasted in another tab, or removed
      void checkLowPower();
      if (!cold && "serviceWorker" in navigator) void navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => {});
      if (!PUBLIC.has(window.location.pathname)) void fetchSession().then((s) => { if (s.enabled && s.stage !== "full") { flushSave(); router.replace("/log-in"); } });
      setPay(checkoutPending());
      // A page that has been asleep since yesterday still shows yesterday's date, yesterday's totals and the old build's code. Start it afresh, but never under a read in flight.
      const stale = away >= STALE_MS || (away >= SHORT_MS && dayChanged(since, Date.now()));
      const typing = document.activeElement instanceof HTMLElement && document.activeElement.matches("input:not([type=checkbox]):not([type=radio]):not([type=file]),textarea");
      if (!cold && (stale || updateReady) && !workInFlight() && !typing) reloadOnce();
    };
    const since = { at: Date.now() };
    const cleared = storageLooksCleared(); // read before the first stamp below, which would hide the signs
    const nudged = (() => { try { const n = Number(window.localStorage.getItem("overbill:install-nudge")); return n > 0 && Date.now() - n < 14 * 86_400_000; } catch { return false; } })();
    const off = [
      onHide(() => { since.at = Date.now(); flushSave(); }),
      onResume((away, cold) => afterAway(away, cold, cold ? Date.now() - away : since.at)),
    ];
    coldStart();
    const kick = setTimeout(() => {
      setPay(checkoutPending()); void checkLowPower();
      if (hasRealBills()) markSeen(); // from now on a cleared browser can be told apart from a new one
      setSaved(cleared ? "cleared" : isIosBrowserTab() && hasRealBills() && !nudged ? "install" : null);
    }, 3000); // after start-up, so the page still loading is not mistaken for a slow phone
    watchBattery();

    // A new version took over while this page was open: its old files are gone, so the next unseen screen would fail to load.
    const sw = "serviceWorker" in navigator ? navigator.serviceWorker : undefined;
    const had = !!sw?.controller;
    const onController = () => { if (had) updateReady = true; };
    sw?.addEventListener("controllerchange", onController);
    // A screen whose code could not be fetched: start again once, from the network.
    const onFail = (m: string) => { if (CHUNK_ERROR.test(m) && !workInFlight()) reloadOnce(); };
    const onError = (e: ErrorEvent) => onFail(`${e.error?.name ?? ""} ${e.message ?? ""}`);
    const onReject = (e: PromiseRejectionEvent) => onFail(`${(e.reason as { name?: string })?.name ?? ""} ${(e.reason as { message?: string })?.message ?? ""}`);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onReject);
    return () => { off.forEach((f) => f()); clearTimeout(kick); sw?.removeEventListener("controllerchange", onController); window.removeEventListener("error", onError); window.removeEventListener("unhandledrejection", onReject); };
  }, [router]);

  if (PUBLIC.has(path)) return null;
  const closeSaved = () => { try { window.localStorage.setItem("overbill:install-nudge", String(Date.now())); } catch { /* storage blocked */ } setSaved(null); };
  if (saved) return (
    <div role="status" className="fixed inset-x-3 bottom-24 z-[60] mx-auto flex max-w-md items-start gap-3 rounded-xl bg-card p-3 text-sm shadow-lg ring-1 ring-line lg:bottom-6 lg:left-auto" data-no-print>
      {saved === "cleared"
        ? <p className="flex-1"><strong>Your saved bills are gone.</strong> Safari clears a website’s storage after a week unused, and this one was cleared. Restore from a backup file in <Link href="/settings" className="font-semibold text-primary underline">Settings</Link>. To stop it happening again, tap Share, then Add to Home Screen.</p>
        : <p className="flex-1"><strong>Keep your bills safe on this iPhone.</strong> Safari clears a website’s storage after a week unused. Tap Share, then Add to Home Screen, and Overbill is exempt. A backup in <Link href="/settings" className="font-semibold text-primary underline">Settings</Link> covers the rest.</p>}
      <button type="button" aria-label="Dismiss" onClick={closeSaved} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted"><X className="size-4" aria-hidden /></button>
    </div>
  );
  if (!pay || !paywallOn()) return null;
  return (
    <div role="status" className="fixed inset-x-3 bottom-24 z-[60] mx-auto flex max-w-md items-start gap-3 rounded-xl bg-card p-3 text-sm shadow-lg ring-1 ring-line lg:bottom-6 lg:left-auto" data-no-print>
      <p className="flex-1">Did the payment finish? If something interrupted it, your licence key arrives by email once it has. Paste it in <Link href="/settings" className="font-semibold text-primary underline">Settings, Plan</Link> to unlock.</p>
      <button type="button" aria-label="Dismiss" onClick={() => { clearCheckoutNote(); setPay(false); }} className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted"><X className="size-4" aria-hidden /></button>
    </div>
  );
}
