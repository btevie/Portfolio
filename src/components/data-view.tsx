"use client";
import { buildJournal, journalCsv } from "@/lib/ledger";
import { withBom } from "@/lib/download";
import { readSnapshot, type Snapshot } from "@/lib/data/snapshot";
import { downloadBlob, openBlobInTab } from "@/lib/download";
import { markBackedUp } from "@/lib/backup";
import { Download, FileSpreadsheet, Lock, RotateCcw, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};
import { chooseBackupFile, currentBackupFile, fileBackupSupported, reconnectBackupFile, stopBackupFile } from "@/lib/file-backup";
import { actions, hasOwnData, useAppState } from "@/lib/data/store";
import { parseStoredState } from "@/lib/data/validate-state";
import { forgetLocalFlags } from "@/lib/get-started";
import { InfoTip } from "@/components/ui/info-tip";
import { Button, Modal } from "@/components/ui";
import { decryptBackup, encryptBackup, isEncryptedBackup, MIN_PASSPHRASE } from "@/lib/crypto-backup";
import { auditAll } from "@/lib/data/selectors";
import { buildManifest, findingsCsv } from "@/lib/export-pack";

/** Plain words for why a file could not be used: cut off or edited, as opposed to some other file. */
function notBackup(raw: string) {
  try { JSON.parse(raw); } catch { if (raw.trimStart().startsWith("{")) return "That file looks damaged or incomplete. Try another copy of your backup. Nothing was changed."; }
  return "That file is not an Overbill backup. Nothing was changed.";
}

function download(name: string, text: string, type: string) {
  downloadBlob(text, name, type);
}

const MAX_BYTES = 10 * 1024 * 1024;

export function DataView({ embedded }: { embedded?: boolean }) {
  const s = useAppState();
  const file = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  const [confirmSample, setConfirmSample] = useState(false);
  const [includeMedical, setIncludeMedical] = useState(false);
  const [pending, setPending] = useState<{ raw: string; invoices: number; vendors: number; cases: number; dropped: number } | null>(null);
  const [passphrase, setPassphrase] = useState("");
  const [locked, setLocked] = useState<string | null>(null); // an encrypted file waiting for its passphrase
  const [unlockWith, setUnlockWith] = useState("");

  const [autoFile, setAutoFile] = useState<{ name: string; ready: boolean } | null>(null);
  // Whether the browser can keep a backup file is only known in the browser, so it is read after the page loads (reading it while rendering made the server and browser lists differ).
  const canFileBackup = useSyncExternalStore(noopSubscribe, fileBackupSupported, () => false);
  useEffect(() => { void currentBackupFile().then(setAutoFile).catch(() => setAutoFile(null)); }, []);
  // Measured after the page loads: the server only knows the sample set, so measuring during render made the two disagree.
  const inBrowser = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const measured = useMemo(() => new Blob([JSON.stringify(s)]).size, [s]);
  const usedBytes = inBrowser ? measured : null;
  const QUOTA = 5 * 1024 * 1024; // typical localStorage limit; the IndexedDB copy has far more room
  const usedPct = usedBytes === null ? 0 : Math.min(100, Math.round((usedBytes / QUOTA) * 100));
  const stateJson = () => JSON.stringify({ ...s, exportedAt: new Date().toISOString() }, null, 2);
  async function autoBackupOn() {
    try { const name = await chooseBackupFile(stateJson()); setAutoFile({ name, ready: true }); setMsg({ ok: true, text: `Saving to ${name} after every change.` }); }
    catch (e) { if (!(e instanceof DOMException && e.name === "AbortError")) setMsg({ ok: false, text: "Could not save to that file." }); }
  }
  async function autoBackupReconnect() {
    try { const ok = await reconnectBackupFile(stateJson()); if (ok) setAutoFile((f) => (f ? { ...f, ready: true } : f)); else setMsg({ ok: false, text: "Permission was not given, so the file is not being updated." }); }
    catch { setMsg({ ok: false, text: "Could not save to that file." }); }
  }
  async function autoBackupOff() { await stopBackupFile(); setAutoFile(null); setMsg({ ok: true, text: "Automatic file backup is off. The file you chose was left where it is." }); }

  function backup() {
    const blob = new Blob([JSON.stringify({ ...s, exportedAt: new Date().toISOString() }, null, 2)], { type: "application/json" });
    downloadBlob(blob, "overbill-backup.json"); markBackedUp();
    setMsg({ ok: true, text: "Backup downloaded." });
  }

  async function backupEncrypted() {
    if (passphrase.length < MIN_PASSPHRASE) { setMsg({ ok: false, text: `Use a passphrase of at least ${MIN_PASSPHRASE} characters. Overbill cannot recover it if you forget it.` }); return; }
    const enc = await encryptBackup(JSON.stringify({ ...s, exportedAt: new Date().toISOString() }), passphrase);
    download("overbill-backup.encrypted.json", enc, "application/json"); markBackedUp(); setPassphrase("");
    setMsg({ ok: true, text: "Encrypted backup downloaded. Keep the passphrase safe: without it the file cannot be opened." });
  }

  function exportJournal() {
    const { lines, entries, skipped } = buildJournal(s, auditAll(s), { includeMedical });
    if (!entries) { setMsg({ ok: false, text: `Nothing to export yet.${skipped.length ? ` ${skipped.length} item(s) were held back, for example: ${skipped[0].reason}.` : ""}` }); return; }
    download("overbill-journal.csv", journalCsv(lines), "text/csv");
    setMsg({ ok: true, text: `Exported ${entries} balanced entr${entries === 1 ? "y" : "ies"}.${skipped.length ? ` ${skipped.length} held back (open findings, medical or possible double refunds).` : ""}` });
  }

  async function accountantPack() {
    const { csv: plain, rows, medicalLeftOut } = findingsCsv(s, auditAll(s), { includeMedical });
    const csv = withBom(plain); // hash exactly the bytes that are saved
    download("overbill-findings.csv", csv, "text/csv");
    download("overbill-manifest.json", await buildManifest(csv, rows), "application/json");
    setMsg({ ok: true, text: rows ? `Exported ${rows} finding${rows === 1 ? "" : "s"} and a manifest with a file hash.${medicalLeftOut ? ` ${medicalLeftOut} on medical bills were left out. Tick "Include medical bills" to add them.` : ""}` : "No findings to export yet. The files hold only the header and manifest." });
  }

  const selection = useRef(0); // each file choice gets a number; a read that finishes after a newer choice is ignored
  const unlockRun = useRef(0); // bumped on cancel so a decryption that finishes afterwards is ignored
  function cancelUnlock() { unlockRun.current++; setLocked(null); setUnlockWith(""); }

  async function unlock() {
    if (!locked) return;
    const run = ++unlockRun.current;
    const plain = await decryptBackup(locked, unlockWith);
    if (run !== unlockRun.current) return;
    if (plain === null) { setMsg({ ok: false, text: "Wrong passphrase, or the file was changed. Nothing was changed." }); return; }
    setLocked(null); setUnlockWith(""); stage(plain);
  }

  function stage(raw: string) {
    const parsed = parseStoredState(raw);
    if (!parsed) setMsg({ ok: false, text: notBackup(raw) });
    else { setMsg(null); setPending({ raw, invoices: parsed.state.invoices.length, vendors: parsed.state.vendors.length, cases: parsed.state.recovery.length, dropped: parsed.dropped }); }
  }

  async function restore(f: File | undefined) {
    const mine = ++selection.current; // invalidates earlier selections, even if this one turns out to be invalid
    if (!f) return;
    if (f.size > MAX_BYTES) { setMsg({ ok: false, text: "That file is too large to be an Overbill backup." }); return; }
    const raw = await f.text();
    if (mine !== selection.current) return;
    if (isEncryptedBackup(raw)) { setLocked(raw); setMsg(null); if (file.current) file.current.value = ""; return; }
    const parsed = parseStoredState(raw);
    if (!parsed) setMsg({ ok: false, text: notBackup(raw) });
    else { setMsg(null); setPending({ raw, invoices: parsed.state.invoices.length, vendors: parsed.state.vendors.length, cases: parsed.state.recovery.length, dropped: parsed.dropped }); }
    if (file.current) file.current.value = "";
  }

  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  useEffect(() => { let live = true; void readSnapshot().then((v) => { if (live) setSnapshot(v); }); return () => { live = false; }; }, [s]);
  const [confirmSnapshot, setConfirmSnapshot] = useState(false);

  const rows = [
    { icon: Download, title: "Download a backup", text: "One file with your invoices, vendors, recovery cases and settings.", action: <Button variant="primary" onClick={backup}>Download backup</Button> },
    { icon: Lock, title: "Download an encrypted backup", text: "Locked with a passphrase you choose, in your browser. Overbill cannot recover a forgotten passphrase.", action: (
      <div className="flex w-full flex-col gap-2 sm:w-64"><label htmlFor="bk-pass" className="sr-only">Passphrase for the encrypted backup</label><input id="bk-pass" type="password" autoComplete="new-password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder={`Passphrase (${MIN_PASSPHRASE}+ characters)`} className="h-11 rounded-xl border bg-card px-3 text-sm" /><Button onClick={backupEncrypted}>Download encrypted backup</Button></div>) },
    { icon: FileSpreadsheet, title: "Export accounting journal", text: "Balanced debit and credit rows for bills with nothing left to check, credit notes and refunds you recorded as received, split by tax category. Medical bills follow the \"Include medical bills\" tick. Check the accounts with your bookkeeper.", action: <Button onClick={exportJournal}>Download journal CSV</Button> },
    { icon: FileSpreadsheet, title: "Export findings for your accountant", text: "A CSV of every finding with its figures and your decisions, plus a manifest with the file's hash. Findings are possible problems, not confirmed errors. Medical bills are left out unless you tick the box.", action: <div className="flex flex-col gap-2"><label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[var(--primary)]" checked={includeMedical} onChange={(e) => setIncludeMedical(e.target.checked)} />Include medical bills (health information)</label><Button onClick={accountantPack}>Export findings (CSV)</Button></div> },
    ...(canFileBackup ? [{ icon: Download, title: "Keep a backup file up to date", text: autoFile ? `Saving to ${autoFile.name} after every change${autoFile.ready ? "." : ", but your browser needs your permission again."}` : "Pick a file once and Overbill rewrites it after every change, so clearing browser data cannot erase your invoices. The file is not encrypted: keep it somewhere private. Not available while the app lock is on.", action: autoFile ? <div className="flex flex-wrap gap-2">{!autoFile.ready && <Button variant="primary" onClick={autoBackupReconnect}>Allow again</Button>}<Button onClick={autoBackupOff}>Turn off</Button></div> : <Button variant="primary" onClick={autoBackupOn}>Choose backup file</Button> }] : []),
    { icon: Upload, title: "Restore from a backup", text: "Replaces what is here with the file you choose.", action: <Button onClick={() => file.current?.click()}>Choose backup file</Button> },
    { icon: RotateCcw, title: "Load sample data", text: "Fictional vendors and invoices, so you can look around. This replaces what is here now, so you will be asked first if you have your own data.", action: <Button onClick={() => { if (hasOwnData(s)) setConfirmSample(true); else { actions.resetDemo(); setMsg({ ok: true, text: "Sample data loaded." }); } }}>Load sample data</Button> },
    ...(snapshot ? [{ icon: RotateCcw, title: "Copy from before an update", text: `Saved ${snapshot.at.slice(0, 10)}${snapshot.dropped ? `, when ${snapshot.dropped} unreadable record(s) were skipped` : ", before this version first saved your data"}. Restoring replaces what is here.`, action: <Button onClick={() => setConfirmSnapshot(true)}>Restore earlier copy</Button> }] : []),
    { icon: Trash2, title: "Erase everything", text: "Removes every invoice, vendor and case, and blanks your profile.", action: <Button variant="danger" onClick={() => setConfirm(true)}>Erase all data</Button> },
  ];

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Right now: <strong className="text-foreground">{s.invoices.length}</strong> invoices, <strong className="text-foreground">{s.vendors.length}</strong> vendors and <strong className="text-foreground">{s.recovery.length}</strong> recovery cases. Saved details in this browser are not encrypted; backups can be.
      </p>
      <p className="text-sm text-muted-foreground" data-testid="storage-use">
        Browser storage: <strong className="text-foreground">{usedBytes === null ? "…" : `${(usedBytes / 1024).toFixed(0)} KB`}</strong> of about 5 MB{usedBytes === null ? "" : ` (${usedPct}%)`}.
        {usedPct >= 70 && <span className="text-warn"> Getting full: download a backup and archive old invoices. A second copy is kept in IndexedDB, which has more room.</span>}
      </p>
      <input ref={file} type="file" accept="application/json,.json" aria-label="Choose backup file" className="sr-only" onChange={(e) => restore(e.target.files?.[0])} />
      <div className="divide-y rounded-xl border">
        {rows.filter((r) => !(embedded && r.title === "Erase everything")).map((r) => (
          <div key={r.title} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-3"><r.icon className="mt-1 size-5 shrink-0 text-muted-foreground" aria-hidden /><div><p className="flex items-center gap-1 text-sm font-semibold">{r.title}<InfoTip label={r.title}>{r.text}</InfoTip></p></div></div>
            <div className="[&_button]:w-full sm:[&_button]:w-auto">{r.action}</div>
          </div>
        ))}
      </div>
      <div role="status" aria-live="polite" className="min-h-6">{msg && <p className={msg.ok ? "text-base font-medium text-ok" : "text-base font-medium text-bad"}>{msg.text}</p>}</div>

      <Modal open={!!pending} onClose={() => setPending(null)} title="Replace your data with this backup?">
        {pending && <p className="text-sm text-muted-foreground">The backup holds {pending.invoices} invoices, {pending.vendors} vendors and {pending.cases} recovery cases{pending.dropped ? `, and ${pending.dropped} invalid or repeated record${pending.dropped === 1 ? "" : "s"} will be skipped` : ""}. It replaces what is here now. Download a backup of your current data first if you want to keep it.</p>}
        <div className="mt-5 grid gap-2 sm:flex sm:justify-end">
          <Button onClick={() => setPending(null)}>Cancel</Button>
          <Button onClick={backup}>Download current data first</Button>
          <Button variant="primary" onClick={() => { if (!pending) return; const res = actions.importBackup(pending.raw); setMsg(res ? { ok: true, text: res.dropped ? `Backup restored. ${res.dropped} invalid or repeated record${res.dropped === 1 ? " was" : "s were"} skipped.` : "Backup restored." } : { ok: false, text: "That file is not an Overbill backup. Nothing was changed." }); setPending(null); }}>Replace my data</Button>
        </div>
      </Modal>
      <Modal open={confirmSnapshot} onClose={() => setConfirmSnapshot(false)} title="Replace your data with the earlier copy?">
        <p className="text-sm text-muted-foreground">This replaces what is here now. Download a backup of your current data first if you want to keep it.</p>
        <div className="mt-5 grid gap-2 sm:flex sm:justify-end">
          <Button onClick={() => setConfirmSnapshot(false)}>Cancel</Button>
          <Button onClick={backup}>Download current data first</Button>
          <Button variant="primary" onClick={() => { setConfirmSnapshot(false); void actions.restoreSnapshot().then((r) => setMsg(r ? { ok: true, text: "Earlier copy restored." } : { ok: false, text: "That copy could not be read. Nothing was changed." })); }}>Replace my data</Button>
        </div>
      </Modal>
      <Modal open={locked !== null} onClose={cancelUnlock} title="This backup is encrypted">
        <label htmlFor="bk-unlock" className="text-sm text-muted-foreground">Enter the passphrase you chose when you made it.</label>
        <input id="bk-unlock" type="password" autoComplete="current-password" value={unlockWith} onChange={(e) => setUnlockWith(e.target.value)} className="mt-2 h-11 w-full rounded-xl border bg-card px-3 text-sm" />
        <div className="mt-5 flex justify-end gap-2"><Button onClick={cancelUnlock}>Cancel</Button><Button variant="primary" onClick={unlock}>Unlock</Button></div>
      </Modal>
      <Modal open={confirmSample} onClose={() => setConfirmSample(false)} title="Replace your data with sample data?">
        <p className="text-sm text-muted-foreground">Loading the sample set replaces your invoices, credit notes, vendors, agreed rates, review decisions and recovery cases with fictional ones. Your profile and settings stay. Download a backup first if you want to keep what you have.</p>
        <div className="mt-5 grid gap-2 sm:flex sm:justify-end"><Button onClick={() => setConfirmSample(false)}>Cancel</Button><Button onClick={backup}>Download backup first</Button><Button variant="danger" onClick={() => { actions.resetDemo(); setConfirmSample(false); setMsg({ ok: true, text: "Sample data loaded." }); }}>Replace with sample data</Button></div>
      </Modal>
      <Modal open={confirm} onClose={() => { setConfirm(false); setTyped(""); }} title="Erase all data?">
        <p className="text-sm text-muted-foreground">This permanently removes all invoices, vendors and recovery cases, and blanks your profile. Download a backup first if you want a copy.</p>
        <label htmlFor="erase-word" className="mt-4 block text-sm font-medium">Type DELETE to confirm<input id="erase-word" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border bg-card px-3 text-sm" /></label>
        <div className="mt-5 flex justify-end gap-2"><Button onClick={() => { setConfirm(false); setTyped(""); }}>Cancel</Button><Button variant="danger" disabled={typed.trim() !== "DELETE"} onClick={() => { void actions.clearAll().then((ok) => setMsg(ok ? { ok: true, text: "All data erased." } : { ok: false, text: "Data erased, but a copy from before an update could not be removed. Clear this site’s data in your browser settings." })); forgetLocalFlags(); setTyped(""); setConfirm(false); }}>Erase everything</Button></div>
      </Modal>
    </div>
  );
}
