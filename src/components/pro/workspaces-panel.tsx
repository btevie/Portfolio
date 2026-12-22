"use client";
import { todayISO } from "@/lib/calendar-date";
import { useState } from "react";
import { createSeedState } from "@/lib/data/seed";
import { flushSave, freezeSaves } from "@/lib/data/store";
import { mirrorClear } from "@/lib/data/idb-mirror";
import { activeWorkspace, blankState, canSwitch, createWorkspace, deleteWorkspace, readRegistry, renameWorkspace, switchWorkspace, type WorkspaceInfo } from "@/lib/pro/workspaces";
import { CURRENCIES } from "@/lib/currencies";
import { Button, Card, Pill, SectionHeader, fieldClass } from "@/components/ui";

const KINDS: Record<WorkspaceInfo["kind"], string> = { personal: "Personal", business: "Business", client: "Client" };

/** Separate sets of books in this browser. Each has its own bills, vendors, settings and currency; nothing is shared between them. */
export function WorkspacesPanel() {
  const [rev, setRev] = useState(0);
  const [f, setF] = useState({ name: "", kind: "client" as WorkspaceInfo["kind"], currency: "EUR" });
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  void rev;
  const store = typeof window === "undefined" ? null : window.localStorage;
  if (!store) return null;
  const reg = readRegistry(store), blocked = canSwitch(store), here = activeWorkspace(store);
  const bump = () => setRev((n) => n + 1);

  async function go(id: string) {
    if (!store) return;
    setBusy(true);
    flushSave();
    const r = switchWorkspace(store, id, (info, cur) => JSON.stringify(blankState(cur ?? createSeedState(), info.currency)));
    if (!r.ok) { setMsg(r.error); setBusy(false); return; }
    freezeSaves(); // the other workspace is in place; the old state must not be written over it before the reload
    try { await mirrorClear(); } catch { /* the second copy is rebuilt on the next save */ }
    window.location.reload(); // a full reload: the store reads the other workspace from storage
  }
  function add() {
    const r = createWorkspace(store!, f, todayISO());
    setMsg(r.ok ? `Created “${f.name.trim()}”. Switch to it when you are ready.` : r.error);
    if (r.ok) { setF({ ...f, name: "" }); bump(); }
  }
  return (
    <Card data-testid="workspaces">
      <SectionHeader title="Workspaces" description="Keep each client, entity or set of books apart. Bills, vendors, settings, currency and history are never shared between workspaces." />
      <div className="space-y-3 px-4 pb-4 sm:px-6">
        <p className="text-sm">You are in <strong>{here.name}</strong> <Pill>{KINDS[here.kind]} · {here.currency}</Pill></p>
        {blocked && <p role="status" className="rounded-lg bg-muted px-3 py-2 text-sm text-warn">{blocked}</p>}
        <ul className="divide-y divide-border/60 text-sm">
          {reg.list.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 break-words">{w.name} <span className="text-xs text-muted-foreground">{KINDS[w.kind]} · {w.currency}</span></span>
              <span className="flex gap-2">
                {w.id !== reg.active && <Button size="sm" disabled={!!blocked || busy} onClick={() => void go(w.id)}>Switch</Button>}
                <Button size="sm" onClick={() => { const n = window.prompt("New name", w.name); if (n) { const r = renameWorkspace(store, w.id, n); if (!r.ok) setMsg(r.error); bump(); } }}>Rename</Button>
                {w.id !== reg.active && <Button size="sm" onClick={() => { if (window.confirm(`Delete “${w.name}” and everything in it from this browser? This cannot be undone.`)) { const r = deleteWorkspace(store, w.id); if (!r.ok) setMsg(r.error); bump(); } }}>Delete</Button>}
              </span>
            </li>
          ))}
        </ul>
        <div className="grid gap-2 sm:grid-cols-4">
          <label className="text-xs sm:col-span-2">New workspace<input className={`${fieldClass} mt-1`} value={f.name} maxLength={60} placeholder="Client name" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="text-xs">Type<select className={`${fieldClass} mt-1`} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as typeof f.kind })}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="text-xs">Currency<select className={`${fieldClass} mt-1`} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        </div>
        <Button onClick={add} disabled={!f.name.trim()}>Create workspace</Button>
        {msg && <p role="status" className="text-sm">{msg}</p>}
        <p className="text-xs text-muted-foreground">Everything stays in this browser. Back up each workspace from the Data page while you are in it: a backup holds only the workspace you are in. A new workspace starts empty.</p>
      </div>
    </Card>
  );
}
