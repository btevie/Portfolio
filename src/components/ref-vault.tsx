"use client";
import { useState } from "react";
import { createRefVault, deleteRefVault, lockRefVault, saveRef, unlockRefVault, useVault, type VendorRef } from "@/lib/ref-vault";
import { copySensitive } from "@/lib/clipboard";
import { Button, Card, fieldClass } from "@/components/ui";

function Unlock({ exists }: { exists: boolean }) {
  const [p, setP] = useState(""), [again, setAgain] = useState(""), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault();
    if (!exists && p !== again) return setMsg("The two passphrases differ.");
    setBusy(true); setMsg("");
    try { await (exists ? unlockRefVault(p) : createRefVault(p)); setP(""); setAgain(""); } catch (x) { setMsg(x instanceof Error ? x.message : "Could not open the vault."); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={go} className="grid gap-2 text-sm">
      <label className="grid gap-1">Vault passphrase<input type="password" autoComplete={exists ? "current-password" : "new-password"} className={fieldClass} value={p} onChange={(e) => setP(e.target.value)} /></label>
      {!exists && <><label className="grid gap-1">Repeat passphrase<input type="password" autoComplete="new-password" className={fieldClass} value={again} onChange={(e) => setAgain(e.target.value)} /></label><p className="text-xs text-muted-foreground">Encrypted on this device. A forgotten passphrase cannot be recovered, and the vault is not in backups.</p></>}
      <div className="flex flex-wrap gap-2"><Button type="submit" disabled={!p || busy}>{busy ? "Working…" : exists ? "Unlock vault" : "Create vault"}</Button>{exists && <Button variant="danger" onClick={() => { if (window.confirm("Delete the vault and every saved reference?")) deleteRefVault(); }}>Delete vault</Button>}</div>
      <p role="alert" className="text-bad empty:hidden">{msg}</p>
    </form>
  );
}

export function RefVaultPanel() {
  const v = useVault();
  return (
    <div className="grid gap-2 p-4 text-sm" data-testid="ref-vault">
      <p className="font-medium">Vendor reference vault</p>
      <p className="text-xs text-muted-foreground">Account IDs, support PINs and cancellation links. Add them on each vendor’s page.</p>
      {v.entries ? <div className="flex flex-wrap items-center gap-2"><span>Unlocked, {Object.keys(v.entries).length} vendor{Object.keys(v.entries).length === 1 ? "" : "s"} saved.</span><Button size="sm" onClick={lockRefVault}>Lock</Button></div> : <Unlock exists={v.exists} />}
    </div>
  );
}

const FIELDS: [keyof VendorRef, string][] = [["accountId", "Account or customer number"], ["supportPin", "Support PIN"], ["portalUrl", "Account portal link"], ["cancelUrl", "Cancellation link"]];

export function VendorRefCard({ vendorId }: { vendorId: string }) {
  const v = useVault();
  return (
    <Card className="mb-5 p-4" data-testid="vendor-ref">
      <details>
        <summary className="min-h-9 cursor-pointer content-center text-sm font-semibold">Account and cancellation reference{v.entries?.[vendorId] ? " (saved)" : ""}</summary>
        <div className="mt-2">{v.entries ? <RefForm key={vendorId} vendorId={vendorId} saved={v.entries[vendorId] ?? {}} /> : <Unlock exists={v.exists} />}</div>
      </details>
    </Card>
  );
}

function RefForm({ vendorId, saved }: { vendorId: string; saved: VendorRef }) {
  const [f, setF] = useState<VendorRef>(saved), [show, setShow] = useState(false), [msg, setMsg] = useState("");
  return (
    <form className="grid gap-2 text-sm sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); saveRef(vendorId, Object.fromEntries(FIELDS.map(([k]) => [k, f[k] ?? ""]))).then(() => setMsg("Saved, encrypted."), (x: Error) => setMsg(x.message)); }}>
      {FIELDS.map(([k, label]) => <label key={k} className="grid gap-1">{label}<input className={fieldClass} autoComplete="off" type={k === "supportPin" && !show ? "password" : "text"} value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}
      <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
        <Button type="submit" variant="primary">Save</Button><Button onClick={() => setShow(!show)}>{show ? "Hide PIN" : "Show PIN"}</Button>
        {saved.accountId && <Button onClick={() => void copySensitive(saved.accountId!).then(() => setMsg("Number copied."), () => setMsg("Could not copy. Select the number and copy it by hand."))}>Copy number</Button>}
        <Button onClick={lockRefVault}>Lock</Button>
        {saved.portalUrl && <a href={saved.portalUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline">Open portal</a>}
        {saved.cancelUrl && <a href={saved.cancelUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-primary underline">Open cancellation page</a>}
      </div>
      {saved.cancelUrl && <ol className="list-decimal pl-5 text-xs text-muted-foreground sm:col-span-2"><li>Open the cancellation page and quote your account number.</li><li>Save the confirmation and end date.</li><li>Stop the direct debit if it continues past that date.</li></ol>}
      <p role="status" className="text-muted-foreground empty:hidden sm:col-span-2">{msg}</p>
    </form>
  );
}
