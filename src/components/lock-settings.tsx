"use client";
import { SelectMenu } from "@/components/ui/select-menu";
import { downloadBlob } from "@/lib/download";
import { workspaceFile } from "@/lib/guard/sovereignty";
import { getMoneyState } from "@/lib/money/store";
import { leverageSnapshot } from "@/lib/leverage-store";
import { subActions } from "@/lib/subs/store";
import { useState, useSyncExternalStore } from "react";
import { Download, LockKeyhole } from "lucide-react";
import { markBackedUp } from "@/lib/backup";
import { getSnapshotState } from "@/lib/data/store";
import { confirmOwner, disableVault, vaultKdf, enableVault, enableVaultWithPasskey, hiddenLockSeconds, idleMinutes, setHiddenLockSeconds, setIdleMinutes, subscribeLock, vaultEnabled } from "@/lib/data/vault-session";
import { encryptBackup, MIN_PASSPHRASE, passphraseProblem } from "@/lib/vault";
import { Button, fieldClass } from "@/components/ui";
import { lockNow } from "@/components/lock-gate";
import { PanicPanel } from "@/components/security-panel";
import { passkeySupported } from "@/lib/data/passkey";

/** Optional encryption at rest, auto-lock and a lock-now button. Turning it on needs a saved encrypted backup first. */
export function LockSettings() {
  const on = useSyncExternalStore(subscribeLock, vaultEnabled, () => false);
  const minutes = useSyncExternalStore(subscribeLock, idleMinutes, () => 5);
  const hiddenSecs = useSyncExternalStore(subscribeLock, hiddenLockSeconds, () => 60);
  const passkeys = useSyncExternalStore(subscribeLock, passkeySupported, () => false); // only the browser knows, so the server renders without it
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [saved, setSaved] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [offPass, setOffPass] = useState("");
  const byPasskey = useSyncExternalStore(subscribeLock, () => vaultKdf() === "passkey", () => false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const weak = pass ? passphraseProblem(pass) : null;
  const ready = !weak && pass === again;

  async function backup() {
    setBusy(true); setMsg(null);
    try {
      const sealed = await encryptBackup(workspaceFile(getSnapshotState(), subActions.read(), getMoneyState(), leverageSnapshot()), pass);
      downloadBlob(sealed, "overbill-backup.encrypted.json", "application/json");
      markBackedUp(); setSaved(true);
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn't create the backup." }); }
    setBusy(false);
  }
  async function turnOn() {
    setBusy(true); setMsg(null);
    try { await enableVault(pass, () => JSON.stringify(getSnapshotState())); setPass(""); setAgain(""); setSaved(false); setUnderstood(false); setMsg({ ok: true, text: "The lock is on. Your data on this device is now encrypted." }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn't turn the lock on." }); }
    setBusy(false);
  }
  async function turnOnPasskey() {
    setBusy(true); setMsg(null);
    try { await enableVaultWithPasskey(() => JSON.stringify(getSnapshotState())); setPass(""); setAgain(""); setSaved(false); setUnderstood(false); setMsg({ ok: true, text: "The lock is on, tied to your passkey. Keep the backup file: if the passkey is lost, only that backup can restore your data." }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn't set up the passkey." }); }
    setBusy(false);
  }
  async function turnOff() {
    setBusy(true); setMsg(null);
    try { await confirmOwner(offPass); await disableVault(JSON.stringify(getSnapshotState())); setOffPass(""); setMsg({ ok: true, text: "The lock is off. Your data is stored unencrypted again." }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn't turn the lock off." }); }
    setBusy(false);
  }

  return (
    <div className="p-4" data-testid="lock-settings">
      <div className="flex items-start gap-3">
        <LockKeyhole className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Lock this device’s data {on && <span className="ml-1 rounded-full bg-ok-bg px-2 py-0.5 text-xs font-semibold text-ok ring-1 ring-ok-line">On</span>}</p>
          <p className="text-sm text-muted-foreground">Encrypts your data on this device with a passphrase and asks for it again after inactivity. It protects the saved data, not the app while it is open. There is no recovery if you forget the passphrase.</p>
          {on ? (
            <div className="mt-3 space-y-3">
              <label className="block text-sm font-medium" htmlFor="idle-min">Lock after
                <SelectMenu id="idle-min" label="Lock after" className="mt-1.5 max-w-64" value={String(minutes)} onChange={(v) => setIdleMinutes(Number(v))} options={[1, 5, 15, 30].map((n) => ({ value: String(n), label: `${n} minute${n === 1 ? "" : "s"} of inactivity` }))} />
              </label>
              <label className="block text-sm font-medium" htmlFor="hidden-lock">When this tab is out of sight
                <SelectMenu id="hidden-lock" label="When this tab is out of sight" className="mt-1.5 max-w-64" value={String(hiddenSecs)} onChange={(v) => setHiddenLockSeconds(Number(v))} options={[{ value: "0", label: "Lock at once" }, { value: "60", label: "Lock after a minute" }, { value: "300", label: "Lock after 5 minutes" }]} />
              </label>
              {!byPasskey && <label className="block max-w-64 text-sm font-medium" htmlFor="lock-off-pw">Password, to turn the lock off<input id="lock-off-pw" type="password" autoComplete="current-password" className={`${fieldClass} mt-1.5`} value={offPass} onChange={(e) => setOffPass(e.target.value)} /></label>}
              <div className="flex flex-wrap gap-2"><Button variant="primary" data-haptic="heavy" className="min-h-11" onClick={() => void lockNow()}>Lock now</Button><Button data-haptic="heavy" className="min-h-11" disabled={busy || (!byPasskey && !offPass)} onClick={turnOff}>Turn the lock off</Button></div>
            </div>
          ) : (
            <div className="mt-3 space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-medium" htmlFor="lock-pass">Passphrase ({MIN_PASSPHRASE}+ characters)<input id="lock-pass" type="password" autoComplete="new-password" className={`${fieldClass} mt-1.5`} value={pass} onChange={(e) => { setPass(e.target.value); setSaved(false); }} /></label>
                <label className="text-sm font-medium" htmlFor="lock-again">Type it again<input id="lock-again" type="password" autoComplete="new-password" className={`${fieldClass} mt-1.5`} value={again} onChange={(e) => setAgain(e.target.value)} /></label>
              </div>
              {weak && <p role="alert" className="text-sm text-bad">{weak}</p>}
              {pass && again && pass !== again && <p role="alert" className="text-sm text-bad">The two passphrases don’t match yet.</p>}
              <p className="text-xs text-muted-foreground" data-testid="lock-next">{!ready ? "Next: enter the same passphrase twice." : !saved ? "Next: download the backup." : !understood ? "Next: tick the box." : "Ready: turn the lock on."}</p>
              <div className="flex flex-wrap items-center gap-3"><Button className="h-auto min-h-11 max-w-full whitespace-normal py-2 pointer-coarse:h-auto" disabled={!ready || busy} onClick={backup}><Download className="size-4" aria-hidden />1. Download a backup with this passphrase</Button>{saved && <span role="status" className="text-sm text-ok">Backup downloaded. Keep it somewhere safe.</span>}</div>
              <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />I understand that if I forget this passphrase, my data on this device cannot be opened by anyone.</label>
              <Button variant="primary" className="min-h-11" disabled={!ready || !saved || !understood || busy} title={!ready ? "Type the same passphrase twice first" : !saved ? "Download the backup first (step 1)" : !understood ? "Tick the box to confirm you understand" : undefined} onClick={turnOn}>2. Turn the lock on</Button>
              {passkeys && <Button className="h-auto min-h-11 max-w-full whitespace-normal py-2 pointer-coarse:h-auto" disabled={!saved || !understood || busy} title={!saved ? "Download the backup first (step 1)" : !understood ? "Tick the box to confirm you understand" : undefined} onClick={turnOnPasskey}>2b. Or turn it on with a passkey (Touch ID, Face ID, security key)</Button>}
            </div>
          )}
          {msg && <p role="status" className={msg.ok ? "mt-2 text-sm text-ok" : "mt-2 text-sm text-bad"}>{msg.text}</p>}
        </div>
      </div>
      <PanicPanel />
    </div>
  );
}
