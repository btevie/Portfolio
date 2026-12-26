"use client";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { LockKeyhole } from "lucide-react";
import { useRouter } from "next/navigation";
import { triggerHaptic } from "@/lib/haptics";
import { actions, flushSave, getSnapshotState, setRepository } from "@/lib/data/store";
import { localRepository } from "@/lib/data/repository";
import { eraseExtras } from "@/lib/data/erase-extras";
import { announceUnlocked, eraseVault, flushSeal, hiddenLockSeconds, idleMinutes, lastSealFailed, isLocked, PasskeyNotConfirmed, lockVault, subscribeLock, takeFailedTries, UnlockSuperseded, unlockVault, unlockVaultWithPasskey, vaultEnabled, vaultKdf } from "@/lib/data/vault-session";
import { notify } from "@/lib/toast";
import { onResume } from "@/lib/app-lifecycle";
import { setSignedOut } from "@/lib/data/signed-out";
import { passkeySupported } from "@/lib/data/passkey";
import { Button, fieldClass, Modal } from "@/components/ui";

/** Seals what is pending, forgets the key, and drops the data from memory. The app shows the unlock screen. */
const lockChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("overbill-lock") : null;

/** Returns false, and stays unlocked, when the sealed copy could not be written: locking then would throw away unsaved data. */
export async function lockNow(broadcast = true): Promise<boolean> {
  // Drain twice: an edit that lands while the first write is in flight is still sealed before the key is dropped.
  flushSave();
  await flushSeal();
  flushSave();
  await flushSeal();
  if (lastSealFailed()) return false;
  lockVault();
  setRepository(localRepository); // forget the in-memory copy of the data
  if (broadcast) lockChannel?.postMessage({ type: "lock" }); // every other open tab locks and drops its decrypted copy too
  return true;
}

/** While the lock is on and the app is open: lock after inactivity, and when the tab has been hidden for a minute. */
function useAutoLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    let idle: ReturnType<typeof setTimeout>;
    let hiddenAt = 0;
    // Health data (medical bills present) locks sooner.
    const arm = () => { clearTimeout(idle); idle = setTimeout(() => void lockNow(), (getSnapshotState().invoices.some((i) => i.medical) ? Math.min(idleMinutes(), 2) : idleMinutes()) * 60_000); };
    const onVisibility = () => {
      if (document.hidden) { hiddenAt = Date.now(); void flushSeal(); if (hiddenLockSeconds() === 0) void lockNow(); }
      else if (hiddenAt && Date.now() - hiddenAt > Math.max(1, hiddenLockSeconds()) * 1000) void lockNow();
      else arm();
    };
    const events = ["pointerdown", "keydown", "touchstart", "scroll"] as const;
    events.forEach((e) => window.addEventListener(e, arm, { passive: true }));
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flushSeal);
    arm();
    return () => { clearTimeout(idle); events.forEach((e) => window.removeEventListener(e, arm)); document.removeEventListener("visibilitychange", onVisibility); window.removeEventListener("pagehide", flushSeal); };
  }, [active]);
}

function UnlockScreen() {
  const router = useRouter();
  const [pass, setPass] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fails, setFails] = useState(0);
  const [wait, setWait] = useState(0);
  const [erase, setErase] = useState(false);
  const erased = useRef(0); // bumped on erase so an unlock that is still decrypting cannot bring the data back
  const passkey = vaultKdf() === "passkey"; // a hardware-backed lock asks for the passkey, not a passphrase

  // The system sheet can be taken away (call, lock screen, app switch) and never answer. On return, let the person try again instead of showing "Unlocking…" forever.
  useEffect(() => onResume((away) => { if (away > 2000) setTimeout(() => setBusy(false), 4000); }), []);
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);

  const attempt = useRef(0); // only the newest attempt may restore: an older one can answer late

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    if (busy || wait > 0) return;
    setBusy(true); setError("");
    const gen = erased.current;
    const mine = ++attempt.current;
    try {
      const json = passkey ? await unlockVaultWithPasskey() : await unlockVault(pass);
      if (gen !== erased.current) { lockVault(); setBusy(false); return; }
      if (mine !== attempt.current) return;
      if (!actions.restore(json)) { lockVault(); throw new Error("The unlocked data could not be read."); }
      setPass("");
      setSignedOut(false); // unlocking is logging back in
      triggerHaptic("heavy"); announceUnlocked();
      const tries = takeFailedTries();
      // Once, on a device that can do it: Face ID or Touch ID opens the lock faster than typing a password.
      try {
        if (!passkey && passkeySupported() && !window.localStorage.getItem("overbill:passkey-nudged")) {
          window.localStorage.setItem("overbill:passkey-nudged", "1");
          setTimeout(() => notify({ message: "Unlock faster next time with Face ID or Touch ID.", href: "/settings", hrefLabel: "Set up in Settings" }), 1500);
        }
      } catch { /* storage unavailable: skip the tip */ }
      if (tries > 0) notify({ message: `${tries} wrong password attempt${tries === 1 ? " was" : "s were"} made before this unlock.`, tone: "bad" });
      if (["/log-in", "/sign-up"].includes(window.location.pathname)) router.replace("/dashboard"); // client-side: a full load would drop the key
    } catch (err) {
      if (mine !== attempt.current) return;
      if (err instanceof UnlockSuperseded) { setBusy(false); return; } // locked again while this was opening: not a wrong password
      if (err instanceof PasskeyNotConfirmed) setError(err.message); // a Face ID miss or cancel is not a wrong guess: no wait, no count
      else {
        const n = fails + 1;
        setFails(n); setWait(Math.min(2 ** n, 30)); // each wrong try waits longer
        setError(err instanceof Error ? err.message : "Could not unlock.");
      }
    }
    setBusy(false);
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-background px-4" data-testid="unlock-screen">
      <form onSubmit={unlock} className="w-full max-w-sm rounded-xl bg-card p-6 ring-1 ring-line">
        <LockKeyhole className="size-7 text-primary" aria-hidden />
        <h1 className="mt-3 text-xl font-semibold tracking-tight">Overbill is locked</h1>
        <p className="mt-1 text-sm text-muted-foreground">Your data is encrypted on this device. {passkey ? "Confirm with your passkey (Touch ID, Face ID or security key) to open it." : "Enter your password to open it."}</p>
        {!passkey && <><label htmlFor="unlock-pass" className="mt-4 mb-1.5 block text-sm font-medium">Password</label>
        <input id="unlock-pass" type="password" autoComplete="current-password" autoFocus className={fieldClass} value={pass} onChange={(e) => setPass(e.target.value)} /></>}
        {error && <p role="alert" className="mt-2 text-sm text-bad">{error}{wait > 0 ? ` Try again in ${wait}s.` : ""}</p>}
        <Button type="button" variant="primary" className="mt-4 min-h-11 w-full" disabled={busy || wait > 0 || (!passkey && !pass)} onClick={(e) => (e.currentTarget.form as HTMLFormElement).requestSubmit()}>{busy ? "Unlocking…" : passkey ? "Unlock with passkey" : "Unlock"}</Button>
        <button type="button" disabled={busy} onClick={() => setErase(true)} className="mt-4 disabled:opacity-50 min-h-11 w-full cursor-pointer text-sm text-muted-foreground hover:text-bad hover:underline">{passkey ? "Lost the passkey?" : "Forgot the password?"} Erase this device’s data</button>
      </form>
      <Modal open={erase} onClose={() => setErase(false)} title="Erase everything on this device?">
        <p className="text-sm text-muted-foreground">Nobody can recover locked data without {passkey ? "the passkey" : "the password"}, including us. Erasing removes it permanently from this browser. A backup file you saved elsewhere still works.</p>
        <div className="mt-5 flex justify-end gap-2"><Button onClick={() => setErase(false)}>Cancel</Button><Button variant="danger" onClick={() => { erased.current += 1; void eraseVault().then(async (ok) => (await eraseExtras()) && ok).then((ok) => { if (!ok) notify({ message: "Some saved data could not be removed. Clear this site’s data in your browser settings.", tone: "bad" }); }); setRepository(localRepository); setErase(false); }}>Erase everything</Button></div>
      </Modal>
    </main>
  );
}

/** Shows the unlock screen instead of the app while the lock is on and the data is sealed. */
export function LockGate({ children }: { children: ReactNode }) {
  const locked = useLockTimers();
  return locked ? <UnlockScreen /> : <>{children}</>;
}

/** The idle and hidden-tab timers and the lock-all-tabs listener. Also used by the word-only pages, which skip the gate. */
export function useLockTimers(): boolean {
  const locked = useSyncExternalStore(subscribeLock, isLocked, () => false);
  const enabled = useSyncExternalStore(subscribeLock, vaultEnabled, () => false);
  useAutoLock(enabled && !locked);
  // Locking in one tab locks them all. The message carries nothing but its type; anything else is ignored.
  useEffect(() => {
    if (!lockChannel || !enabled) return;
    const onMsg = (e: MessageEvent) => { if (e.data && typeof e.data === "object" && (e.data as { type?: unknown }).type === "lock" && !isLocked()) void lockNow(false); };
    lockChannel.addEventListener("message", onMsg);
    return () => lockChannel.removeEventListener("message", onMsg);
  }, [enabled]);
  return locked;
}
