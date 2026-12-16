"use client";
import { useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui";
import { localRepository } from "@/lib/data/repository";
import { setRepository } from "@/lib/data/store";
import { eraseSealedOnly, eraseVault, lockVault } from "@/lib/data/vault-session";
import { eraseExtras } from "@/lib/data/erase-extras";
import { panic, type WipeGroup } from "@/security/panic";
import { verifyBundle } from "@/security/manifest";

const GROUPS: { id: WipeGroup; label: string }[] = [
  { id: "data", label: "Invoices, vendors, cases and backups kept in this browser" },
  { id: "sealed", label: "The encrypted lock and its sealed copy" },
  { id: "password", label: "The profile password and sign-in" },
  { id: "settings", label: "Settings and preferences" },
];

/** Panic lock (forget everything in memory now) and an optional wipe of what this browser keeps. Nothing is sent anywhere. */
export function PanicPanel() {
  const [picked, setPicked] = useState<WipeGroup[]>([]);
  const [confirm, setConfirm] = useState<"selected" | "all" | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(scope: "lock" | "selected" | "all") {
    setBusy(true);
    const r = await panic(scope, picked, { dropMemory: () => { lockVault(); setRepository(localRepository); }, storage: localStorage, session: sessionStorage, clearSealed: eraseSealedOnly, clearIdb: async () => { const ok = await eraseVault(); return (await eraseExtras()) && ok; } });
    setBusy(false); setConfirm(null);
    if (scope === "lock") { setMsg({ ok: true, text: "Locked. The key and the decrypted copy were dropped from memory." }); return; }
    setMsg(r.failed.length ? { ok: false, text: `Wiped ${r.removed.length} stored item${r.removed.length === 1 ? "" : "s"}, but this could not be cleared: ${r.failed.join(", ")}. Clear this site's data in the browser settings.` } : { ok: true, text: `Wiped ${r.removed.length} stored item${r.removed.length === 1 ? "" : "s"}. Reloading…` });
    // A full page load on purpose: nothing wiped may survive in memory.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (!r.failed.length) setTimeout(() => window.location.href = "/", 800);
  }
  return (
    <div className="mt-6 rounded-xl border border-bad-line p-4" data-testid="panic-panel">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><ShieldAlert className="size-4 text-bad" aria-hidden />Panic lock and wipe</h3>
      <p className="mt-1 text-sm text-muted-foreground">Lock drops the key and the decrypted data from memory at once. Wipe also removes what you choose from this browser. Download a backup first: wiped data cannot be recovered.</p>
      <div className="mt-3 flex flex-wrap gap-2"><Button className="min-h-11" disabled={busy} onClick={() => void run("lock")}>Panic lock</Button></div>
      <fieldset className="mt-3 space-y-1"><legend className="text-xs font-medium text-muted-foreground">Wipe from this browser</legend>
        {GROUPS.map((g) => <label key={g.id} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[var(--primary)]" checked={picked.includes(g.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, g.id] : p.filter((x) => x !== g.id)))} />{g.label}</label>)}
      </fieldset>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {confirm ? <><span className="text-sm font-medium text-bad">{confirm === "all" ? "Erase everything Overbill keeps here?" : `Erase ${picked.length} selected group${picked.length === 1 ? "" : "s"}?`}</span><Button variant="danger" disabled={busy} onClick={() => void run(confirm)}>Yes, wipe now</Button><Button onClick={() => setConfirm(null)}>Cancel</Button></>
          : <><Button variant="danger" disabled={!picked.length || busy} title={!picked.length ? "Tick what to wipe first" : undefined} onClick={() => setConfirm("selected")}>Wipe selected</Button><Button variant="danger" disabled={busy} onClick={() => setConfirm("all")}>Wipe everything</Button></>}
      </div>
      {msg && <p role="status" className={msg.ok ? "mt-2 text-sm text-ok" : "mt-2 text-sm text-bad"}>{msg.text}</p>}
    </div>
  );
}

/** Pick an export and its manifest: says whether every file is unchanged since it was exported. */
export function VerifyExport() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function check(list: FileList | null) {
    if (!list?.length) return;
    const files = await Promise.all([...list].slice(0, 50).map(async (f) => ({ name: f.name, content: f.size > 25 * 1024 * 1024 ? "" : await f.text() })));
    const manifest = files.find((f) => /manifest\.json$/i.test(f.name));
    if (!manifest) { setMsg({ ok: false, text: "Choose the export file and its .manifest.json together." }); return; }
    const r = await verifyBundle(files.filter((f) => f !== manifest), manifest.content);
    setMsg(r.ok ? { ok: true, text: `Verified: ${r.checked} file${r.checked === 1 ? "" : "s"} unchanged since export. This shows they were not edited, not who made them.` } : { ok: false, text: r.problems.join(" ") });
  }
  return (
    <div className="flex flex-col gap-2">
      <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border bg-card px-3 text-sm font-medium"><ShieldCheck className="size-4" aria-hidden />Choose export and manifest<input type="file" multiple className="sr-only" aria-label="Choose an export and its manifest to verify" onChange={(e) => { void check(e.target.files); e.target.value = ""; }} /></label>
      {msg && <p role="status" className={msg.ok ? "text-sm text-ok" : "text-sm text-bad"}>{msg.text}</p>}
    </div>
  );
}
