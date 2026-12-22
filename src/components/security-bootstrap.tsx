"use client";
import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { getSnapshotState } from "@/lib/data/store";
import { installEgressFirewall } from "@/lib/security-firewall";
import { installHoneytoken } from "@/lib/honeytoken";
import { loadChain, saveChain, takeChainPending, verifyStateChain } from "@/lib/state-ledger";
import { logEvent } from "@/lib/diagnostics";
import { lockNow } from "@/components/lock-gate";
import { vaultEnabled } from "@/lib/data/vault-session";

// Runs as soon as this module loads in the browser, before the app's own code makes any request.
if (typeof window !== "undefined") installEgressFirewall();

/** Starts the honeytoken watcher, checks the tamper-evident ledger once per page load, and shows a warning if either fires. */
export function SecurityBootstrap() {
  const [alert, setAlert] = useState<string | null>(null);

  useEffect(() => {
    installHoneytoken(() => { if (vaultEnabled()) void lockNow(); setAlert("Something read a hidden decoy entry in this browser's storage" + (vaultEnabled() ? ", so Overbill locked itself" : "") + ". Browser extensions and developer tools can cause this; if you did not expect it, check your extensions."); });
    const verdict = verifyStateChain(getSnapshotState(), loadChain());
    const cutOff = takeChainPending(); // the last save did not finish (battery, crash, the system closing the app): not tampering
    if (!verdict.ok && cutOff) { saveChain(getSnapshotState()); logEvent("save", "The last save was cut off before it finished; the data was re-checked and kept"); }
    else if (!verdict.ok) queueMicrotask(() => setAlert("Your saved data changed outside Overbill (a record was " + (verdict.reason === "changed" ? "edited" : verdict.reason) + "). If you did not do this, check your browser extensions and restore from a backup before paying anything."));
    const onEvent = (e: Event) => { const d = (e as CustomEvent<{ kind?: string; target?: string }>).detail; if (d?.kind === "egress_blocked") setAlert(`A script tried to send data to ${d.target}. Overbill blocked it. If you did not expect this, a browser extension or a compromised page may be at work.`); };
    window.addEventListener("overbill:security-event", onEvent);
    return () => window.removeEventListener("overbill:security-event", onEvent);
  }, []);

  if (!alert) return null;
  return (
    <div role="alert" className="fixed inset-x-0 top-0 z-[100] flex items-start gap-3 border-b border-bad/40 bg-bad-bg px-4 py-3 text-sm text-bad">
      <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
      <p className="flex-1">{alert}</p>
      <button type="button" className="min-h-11 cursor-pointer font-medium underline" onClick={() => { saveChain(getSnapshotState()); setAlert(null); }}>Dismiss and trust current data</button>
    </div>
  );
}
