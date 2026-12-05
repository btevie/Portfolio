"use client";
import { useEffect, useRef, useState } from "react";
import { mirrorSnapshot, mirrorSnapshots } from "@/lib/data/idb-mirror";
import { actions, getSnapshotState } from "@/lib/data/store";
import { markBackedUp } from "@/lib/backup";
import { openWithPasskey, passkeySupported, sealWithPasskey } from "@/lib/passkey-vault";
import { fmtDate } from "@/lib/format";
import { Button } from "@/components/ui";

/** Passkey-sealed .overbill bundle, daily local snapshots, and muted checks. */
export function BackupExtras() {
  const [msg, setMsg] = useState("");
  const [snaps, setSnaps] = useState<{ day: string; json: string }[]>([]);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { void mirrorSnapshots().then(setSnaps); }, []);
  const restore = (json: string) => { const r = actions.restore(json); setMsg(r ? "Restored." : "That didn't contain valid Overbill data."); };

  async function save() {
    try {
      const sealed = await sealWithPasskey(JSON.stringify(getSnapshotState()));
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([sealed], { type: "application/octet-stream" })); a.download = "backup.overbill"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      markBackedUp(); setMsg("Saved backup.overbill. It opens only where this passkey is available.");
    } catch (e) { setMsg(e instanceof Error ? e.message : "Passkey was cancelled."); }
  }
  async function load(f: File | undefined) {
    if (!f) return;
    try { restore(await openWithPasskey(await f.text())); } catch (e) { setMsg(e instanceof Error && e.message ? e.message : "Couldn't open that bundle."); }
    if (file.current) file.current.value = "";
  }

  return (
    <div className="space-y-3 border-t p-4 text-sm">
      <p className="font-medium">Passkey bundle (.overbill)</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={!passkeySupported()}>Save with passkey</Button>
        <Button onClick={() => file.current?.click()} disabled={!passkeySupported()}>Open with passkey</Button>
        <input ref={file} type="file" accept=".overbill" aria-label="Choose .overbill file" className="sr-only" onChange={(e) => load(e.target.files?.[0])} />
      </div>
      <p className="font-medium">Daily snapshots in this browser <span className="font-normal text-muted-foreground">(not encrypted)</span></p>
      <div className="flex flex-wrap gap-2">{snaps.map((s) => <Button key={s.day} size="sm" onClick={async () => { if (confirm(`Replace current data with the snapshot from ${s.day}?`)) { await mirrorSnapshot(JSON.stringify(getSnapshotState()), "before-restore"); setSnaps(await mirrorSnapshots()); restore(s.json); } }}>Restore {s.day === "before-restore" ? "pre-restore copy" : fmtDate(s.day)}</Button>)}{!snaps.length && <span className="text-muted-foreground">None yet.</span>}</div>
      <p role="status" className="min-h-5">{msg}</p>
    </div>
  );
}
