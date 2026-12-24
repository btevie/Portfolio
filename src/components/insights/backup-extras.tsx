"use client";
import { keepPreRestoreCopy } from "@/lib/pre-restore";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { mirrorSnapshots } from "@/lib/data/idb-mirror";
import { actions, getSnapshotState } from "@/lib/data/store";
import { markBackedUp } from "@/lib/backup";
import { openWithPasskey, passkeySupported, sealWithPasskey } from "@/lib/passkey-vault";
import { fmtDate } from "@/lib/format";
import { Button } from "@/components/ui";
import { workspaceFile, readWorkspace } from "@/lib/guard/sovereignty";
import { subActions } from "@/lib/subs/store";
import { getMoneyState, moneyActions } from "@/lib/money/store";
import { leverageSnapshot, restoreLeverage } from "@/lib/leverage-store";
import { parseStoredState } from "@/lib/data/validate-state";
import { restoreRecon } from "@/lib/recon/store";
import { vaultEnabled } from "@/lib/data/vault-session";

/** Passkey-sealed .overbill bundle, daily local snapshots, and muted checks. */
export function BackupExtras() {
  const [msg, setMsg] = useState("");
  const [snaps, setSnaps] = useState<{ day: string; json: string }[]>([]);
  const file = useRef<HTMLInputElement>(null);
  const passkeys = useSyncExternalStore(() => () => {}, passkeySupported, () => false); // only the browser knows, so the server renders them off
  useEffect(() => { void mirrorSnapshots().then(setSnaps); }, []);
  const [pending, setPending] = useState<{ from: string; json: string; invoices: number; cases: number; dropped: number } | null>(null);
  /** Shows what is in the copy; nothing changes until the person says so. */
  const preview = (from: string, json: string) => {
    const parsed = parseStoredState(readWorkspace(json)?.state ?? json);
    if (!parsed) { setPending(null); setMsg("That didn't contain valid Overbill data."); return; }
    setMsg("");
    setPending({ from, json, invoices: parsed.state.invoices.length, cases: parsed.state.recovery.length, dropped: parsed.dropped });
  };
  const replace = async () => {
    if (!pending) return;
    const chosen = pending;
    setPending(null);
    // With the lock on, nothing readable is written: Undo still brings the bills back.
    if (!(await keepPreRestoreCopy())) { setPending(chosen); return; }
    setSnaps(await mirrorSnapshots());
    const ws = readWorkspace(chosen.json), r = actions.importBackup(ws?.state ?? chosen.json);
    if (r && ws) { if (ws.subscriptions !== undefined && ws.subscriptions !== null) subActions.replace(ws.subscriptions); if (ws.money !== undefined) moneyActions.replace(ws.money); if (ws.leverage !== undefined) void restoreLeverage(ws.leverage); if (ws.recon !== undefined) restoreRecon(ws.recon); }
    setMsg(r ? "Restored." : "That didn't contain valid Overbill data.");
  };

  async function save() {
    try {
      const sealed = await sealWithPasskey(workspaceFile(getSnapshotState(), subActions.read(), getMoneyState(), leverageSnapshot()));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([sealed], { type: "application/octet-stream" })); a.download = "backup.overbill"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      markBackedUp(); setMsg("Saved backup.overbill. It opens only where this passkey is available.");
    } catch (e) { setMsg(e instanceof Error ? e.message : "Passkey was cancelled."); }
  }
  async function load(f: File | undefined) {
    if (!f) return;
    try { preview("the passkey bundle", await openWithPasskey(await f.text())); } catch (e) { setMsg(e instanceof Error && e.message ? e.message : "Couldn't open that bundle."); }
    if (file.current) file.current.value = "";
  }

  return (
    <div className="space-y-3 border-t p-4 text-sm">
      <p className="font-medium">Passkey bundle (.overbill)</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={!passkeys} title={!passkeys ? "Passkeys are not available in this browser" : undefined}>Save with passkey</Button>
        <Button onClick={() => file.current?.click()} disabled={!passkeys} title={!passkeys ? "Passkeys are not available in this browser" : undefined}>Open with passkey</Button>
        <input ref={file} type="file" accept=".overbill" aria-label="Choose .overbill file" className="sr-only" onChange={(e) => load(e.target.files?.[0])} />
      </div>
      <p className="font-medium">Daily snapshots in this browser <span className="font-normal text-muted-foreground">(not encrypted)</span></p>
      <div className="flex flex-wrap gap-2">{snaps.map((s) => <Button key={s.day} size="sm" onClick={() => preview(s.day === "before-restore" ? "the pre-restore copy" : `the snapshot from ${s.day}`, s.json)}>Restore {s.day === "before-restore" ? "pre-restore copy" : fmtDate(s.day)}</Button>)}{!snaps.length && <span className="text-muted-foreground">None yet.</span>}</div>
      {pending && (
        <section aria-label="Restore preview" className="rounded-xl border border-primary/30 bg-primary/5 p-3">
          <p>Replace your data with {pending.from}? It holds {pending.invoices} bill{pending.invoices === 1 ? "" : "s"} and {pending.cases} dispute{pending.cases === 1 ? "" : "s"}{pending.dropped ? `; ${pending.dropped} invalid record${pending.dropped === 1 ? "" : "s"} would be skipped` : ""}. {vaultEnabled() ? "You can undo this." : "A copy of what you have now is kept below as the pre-restore copy."}</p>
          <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" variant="primary" onClick={() => void replace()}>Replace my data</Button><Button size="sm" onClick={() => setPending(null)}>Cancel</Button></div>
        </section>
      )}
      <p role="status" className="min-h-5">{msg}</p>
    </div>
  );
}
