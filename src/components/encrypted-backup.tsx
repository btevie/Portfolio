"use client";
import { keepPreRestoreCopy } from "@/lib/pre-restore";
import { downloadBlob } from "@/lib/download";
import { useRef, useState } from "react";
import { Download, LockKeyhole, Share2, Upload } from "lucide-react";
import { markBackedUp } from "@/lib/backup";
import { actions } from "@/lib/data/store";
import { parseStoredState } from "@/lib/data/validate-state";
import { useCanShare, shareFile } from "@/lib/share";
import { decryptBackup, encryptBackup, MIN_PASSPHRASE } from "@/lib/vault";
import { leverageSnapshot, restoreLeverage } from "@/lib/leverage-store";
import type { AppState } from "@/lib/types";
import { workspaceFile, readWorkspace } from "@/lib/guard/sovereignty";
import { restoreRecon } from "@/lib/recon/store";
import { subActions } from "@/lib/subs/store";
import { getMoneyState, moneyActions } from "@/lib/money/store";
import { InfoTip } from "@/components/ui/info-tip";
import { Button, fieldClass } from "@/components/ui";
import { explainBadBackup } from "@/lib/import-check";

/** Passphrase-protected backup and restore. Encryption happens in this browser; Overbill cannot recover a forgotten passphrase. */
export function EncryptedBackup({ state }: { state: AppState }) {
  const canShare = useCanShare();
  const [pass, setPass] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ json: string; invoices: number; cases: number; dropped: number; extras?: { subscriptions?: unknown; money?: unknown; leverage?: unknown; recon?: unknown } } | null>(null); // decrypted, waiting for the person to confirm
  const file = useRef<HTMLInputElement>(null);
  const gen = useRef(0); // only the latest restore may stage a backup
  const backupJson = () => workspaceFile(state, subActions.read(), getMoneyState(), leverageSnapshot());

  async function download() {
    setBusy(true); setMsg(null);
    try {
      const sealed = await encryptBackup(backupJson(), pass);
      downloadBlob(sealed, "overbill-backup.encrypted.json", "application/json");
      markBackedUp();
      setMsg({ ok: true, text: "Encrypted backup downloaded. Keep the passphrase safe: it can't be recovered." });
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn't create the backup." }); }
    setBusy(false);
  }

  /**
   * Phones: hand the sealed file to the share sheet so it can go straight into Files, iCloud Drive or Google Drive.
   * Safari only opens the sheet inside a tap, and sealing takes a moment, so if the sheet is refused the sealed file waits
   * behind a second "Share backup" tap instead of being thrown away.
   */
  const [readyRaw, setReady] = useState<{ file: File; pass: string; state: AppState } | null>(null);
  // A sealed file is only reusable while the passphrase and the data it was sealed from are unchanged.
  const ready = readyRaw && readyRaw.pass === pass && readyRaw.state === state ? readyRaw.file : null;
  async function share() {
    setBusy(true); setMsg(null);
    try {
      let file = ready;
      if (!file) {
        const sealed = await encryptBackup(backupJson(), pass);
        file = new File([sealed], "overbill-backup.encrypted.json", { type: "application/json" });
      }
      const r = await shareFile(file, "Overbill encrypted backup");
      if (r === "shared") { markBackedUp(); setReady(null); setMsg({ ok: true, text: "Encrypted backup shared. Keep the passphrase safe: it can't be recovered." }); }
      else if (r === "cancelled") setReady({ file, pass, state });
      else if (!ready) { setReady({ file, pass, state }); setMsg({ ok: true, text: "Backup sealed. Tap Share backup to choose where it goes." }); }
      else { setReady(null); setMsg({ ok: false, text: "This browser can't share files. Use Download instead." }); }
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn't create the backup." }); }
    setBusy(false);
  }

  async function restore(f: File | undefined) {
    if (!f) return;
    const mine = ++gen.current;
    setBusy(true); setMsg(null); setPending(null); // a backup staged earlier must not stay confirmable while another one opens or after it fails
    try {
      const decrypted = await decryptBackup(await f.text(), pass);
      const ws = readWorkspace(decrypted);
      const json = ws?.state ?? decrypted;
      const parsed = parseStoredState(json);
      if (mine !== gen.current) return;
      if (parsed) setPending({ json, invoices: parsed.state.invoices.length, cases: parsed.state.recovery.length, dropped: parsed.dropped, ...(ws ? { extras: { subscriptions: ws.subscriptions, money: ws.money, leverage: ws.leverage, recon: ws.recon } } : {}) });
      else setMsg({ ok: false, text: explainBadBackup(decrypted) });
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : "Couldn't open the backup." }); }
    if (file.current) file.current.value = "";
    setBusy(false);
  }

  async function confirmRestore() {
    if (!pending) return;
    const chosen = pending;
    setPending(null); // confirmed: nothing else can be staged over it or cancel it while the copy is saved
    if (!(await keepPreRestoreCopy())) { setPending(chosen); return; }
    const r = actions.importBackup(chosen.json);
    if (r) {
      const extras = chosen.extras;
      if (extras?.subscriptions !== undefined && extras.subscriptions !== null) subActions.replace(extras.subscriptions);
      if (extras?.money !== undefined) moneyActions.replace(extras.money);
      if (extras?.recon !== undefined) restoreRecon(extras.recon);
      let legacyLeverage: unknown;
      if (!extras) { try { legacyLeverage = (JSON.parse(pending.json) as { leverage?: unknown; recon?: unknown }).leverage; } catch { /* legacy backup has no side data */ } }
      void restoreLeverage(extras?.leverage ?? legacyLeverage);
    }
    setMsg(r ? { ok: true, text: `Restored${r.dropped ? ` (${r.dropped} invalid records skipped)` : ""}.` } : { ok: false, text: "That backup didn't contain valid Overbill data. Nothing was changed." });
  }

  return (
    <div className="p-4">
      <div className="flex items-start gap-3">
        <LockKeyhole className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-sm font-medium">Encrypted backup<InfoTip label="encrypted backup">Seal your data with a passphrase before you save it anywhere. It is encrypted in this browser.</InfoTip></p>
          <p className="text-sm text-muted-foreground">A forgotten passphrase can’t be recovered.</p>
          <label htmlFor="vault-pass" className="mt-3 mb-1.5 block text-sm font-medium">Passphrase <span className="font-normal text-muted-foreground">(at least {MIN_PASSPHRASE} characters)</span></label>
          <input id="vault-pass" type="password" autoComplete="new-password" className={`${fieldClass} max-w-sm`} value={pass} onChange={(e) => setPass(e.target.value)} />
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={download} disabled={busy || pass.length < MIN_PASSPHRASE} title={pass.length < MIN_PASSPHRASE ? `Type a passphrase of at least ${MIN_PASSPHRASE} characters first` : undefined}><Download className="size-4" aria-hidden />Download encrypted backup</Button>
            {canShare && <Button onClick={share} disabled={busy || pass.length < MIN_PASSPHRASE}><Share2 className="size-4" aria-hidden />{ready ? "Share backup" : "Save to Files / share"}</Button>}
            <Button className="h-auto min-h-10 max-w-full whitespace-normal py-1.5" onClick={() => file.current?.click()} disabled={busy || !pass} title={!pass ? "Type the backup's passphrase first" : undefined}><Upload className="size-4" aria-hidden />Restore from encrypted backup</Button>
            <input ref={file} type="file" accept=".json,application/json" aria-label="Choose encrypted backup file" disabled={busy} className="sr-only" onChange={(e) => restore(e.target.files?.[0])} />
          </div>
          {pending && (
            <div role="alert" className="mt-3 rounded-xl border p-3 text-sm">
              <p>This backup holds {pending.invoices} invoice{pending.invoices === 1 ? "" : "s"} and {pending.cases} recovery case{pending.cases === 1 ? "" : "s"}{pending.dropped ? ` (${pending.dropped} invalid records will be skipped)` : ""}. Restoring replaces everything currently here. Download a backup first if you may need it.</p>
              <div className="mt-2 flex gap-2"><Button onClick={() => setPending(null)}>Cancel</Button><Button variant="primary" disabled={busy} onClick={confirmRestore}>Replace my data</Button></div>
            </div>
          )}
          {msg && <p role="status" className={msg.ok ? "mt-2 text-sm text-ok" : "mt-2 text-sm text-bad"}>{msg.text}</p>}
        </div>
      </div>
    </div>
  );
}
