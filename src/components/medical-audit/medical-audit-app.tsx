"use client";
import { todayISO } from "@/lib/calendar-date";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EyeOff, Eye, Lock, ShieldCheck, WifiOff } from "lucide-react";
import { Button, Card, Field, fieldClass, PageHeader, Pill } from "@/components/ui";
import { copySensitive } from "@/lib/clipboard";
import { downloadBlob } from "@/lib/download";
import { notify } from "@/lib/toast";
import { auditEpisode, groupEpisodes, idbStore, itemizedBillRequest, medicalDisputeLetter, MedicalVault, medicalWorkpaperCsv, redactPhi, runMedicalAudit, type VaultState, type WorkspaceBill } from "@/lib/medical-audit";
import { parseBillLines, parseEobAdjustments, parseEobLines, parsePostedAdjustments, parseEstimate } from "@/lib/medical-audit/entry";
import { fmt, minorOf } from "@/lib/medical-audit/money";
import { fromEobLine, fromProviderLine, linkRecords } from "@/quant/detect/linkage";

let vault: MedicalVault | null = null;
const getVault = () => (vault ??= new MedicalVault(idbStore()));
const today = () => todayISO();

/** Private medical bill audit: a sealed workspace of its own, kept apart from the rest of Overbill. */
export function MedicalAuditApp() {
  const v = getVault();
  const [state, setState] = useState<VaultState | "loading">("loading");
  const [bills, setBills] = useState<WorkspaceBill[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [mask, setMask] = useState(true);
  const [pass, setPass] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => { setState(await v.state()); }, [v]);
  useEffect(() => {
    void v.state().then(setState);
    // Something half typed gets a minute, so looking a figure up in another tab does not throw it away. Otherwise the lock is immediate.
    const typing = () => (Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-medical-work] input:not([type=password]):not([type=file]):not([type=checkbox]):not([type=date]), [data-medical-work] textarea")).some((f) => f.value.trim()) ? 60_000 : 0);
    const off = v.attachAutoLock(window, document, typing);
    // Everything decrypted is dropped from the page the moment the vault locks.
    const gone = v.onLock(() => { setBills([]); setOpen(null); setPass(""); void refresh(); });
    return () => { off(); gone(); v.lock(); };
  }, [v, refresh]);

  const load = useCallback(async () => setBills(await v.listBills()), [v]);
  const enter = async (create: boolean) => {
    setBusy(true); setErr("");
    try { await (create ? v.create(pass) : v.unlock(pass)); setPass(""); await load(); await refresh(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const status = (
    <div role="status" aria-label="Privacy status" className="flex flex-wrap items-center gap-2 text-xs">
      <Pill tone="ok"><ShieldCheck className="mr-1 inline size-3.5" aria-hidden />Sealed on this device: AES-256-GCM</Pill>
      <Pill tone="ok"><WifiOff className="mr-1 inline size-3.5" aria-hidden />No network use on this page</Pill>
      <Pill tone={state === "unlocked" ? "warn" : "neutral"}><Lock className="mr-1 inline size-3.5" aria-hidden />{state === "unlocked" ? "Unlocked: locks after 2 min idle, or when you leave the tab (1 min later if something is half typed)" : state === "none" ? "No vault yet" : "Locked"}</Pill>
      <Button size="sm" variant="secondary" aria-pressed={mask} onClick={() => setMask(!mask)}>{mask ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}{mask ? "Names and IDs hidden" : "Names and IDs shown"}</Button>
      {state === "unlocked" && <Button size="sm" variant="secondary" onClick={() => v.lock()}>Lock now</Button>}
    </div>
  );

  return (
    <div className="space-y-4">
      <PageHeader title="Private medical bill audit" description="Compare a provider bill with your insurer's statement (EOB). Everything is encrypted before it is saved, and nothing leaves this device." />
      {status}
      {state === "loading" ? null : state !== "unlocked" ? (
        <Card className="max-w-lg space-y-3 p-4">
          <Field label={state === "none" ? "Choose a passphrase (12+ characters)" : "Passphrase"} htmlFor="mv-pass" hint={state === "none" ? "There is no recovery. If you forget it, the data cannot be opened." : undefined}>
            <input id="mv-pass" type="password" autoComplete="off" className={fieldClass} value={pass} onChange={(e) => setPass(e.target.value)} onKeyDown={(e) => e.key === "Enter" && pass && void enter(state === "none")} />
          </Field>
          {err && <p role="alert" className="text-sm text-bad">{err}</p>}
          <Button variant="primary" disabled={busy || !pass} onClick={() => void enter(state === "none")}>{state === "none" ? "Create private vault" : "Unlock"}</Button>
        </Card>
      ) : (
        <div data-medical-work><Workspace v={v} bills={bills} open={open} setOpen={setOpen} mask={mask} reload={load} /></div>
      )}
    </div>
  );
}

function Workspace({ v, bills, open, setOpen, mask, reload }: { v: MedicalVault; bills: WorkspaceBill[]; open: string | null; setOpen: (id: string | null) => void; mask: boolean; reload: () => Promise<void> }) {
  const sel = bills.find((b) => b.id === open);
  const fileRef = useRef<HTMLInputElement>(null);
  const [ask, setAsk] = useState<null | { kind: "backup" } | { kind: "restore"; file: File }>(null);
  const [bp, setBp] = useState("");
  const go = async () => {
    const a = ask;
    if (!a) return;
    try {
      if (a.kind === "backup") downloadBlob(await v.exportBackup(bp), `medical-audit-backup-${today()}.json`, "application/json");
      else { notify({ message: `Restored ${await v.importBackup(await a.file.text(), bp)} bill(s).`, tone: "ok" }); await reload(); }
      setAsk(null); setBp("");
    } catch (e) { notify({ message: (e as Error).message, tone: "bad" }); }
  };
  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2"><Button variant="primary" onClick={() => setOpen("new")}>Add a bill</Button>{open !== null && <Button variant="secondary" onClick={() => setOpen(null)}>All bills</Button>}</div>
        <ul className="space-y-1">{bills.map((b) => <li key={b.id}><button type="button" className="w-full cursor-pointer rounded-lg px-3 py-2 text-left text-sm ring-1 ring-border hover:bg-muted" onClick={() => setOpen(b.id)}>{mask ? redactPhi(b.title, b.phi) : b.title}<span className="block text-xs text-muted-foreground">{b.provider} · {b.createdAt}</span></button></li>)}</ul>
        <div className="flex flex-wrap gap-2 pt-2"><Button size="sm" variant="secondary" onClick={() => { setBp(""); setAsk({ kind: "backup" }); }}>Encrypted backup</Button><Button size="sm" variant="secondary" onClick={() => fileRef.current?.click()}>Restore</Button></div>
        <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setBp(""); setAsk({ kind: "restore", file: f }); } }} />
        {ask && (
          <div className="space-y-2 rounded-lg p-3 ring-1 ring-border">
            <Field label={ask.kind === "backup" ? "Backup passphrase (12+ characters, separate from your vault's)" : "Passphrase of that backup"} htmlFor="mv-bp"><input id="mv-bp" type="password" autoComplete="off" className={fieldClass} value={bp} onChange={(e) => setBp(e.target.value)} /></Field>
            <div className="flex gap-2"><Button size="sm" variant="primary" disabled={!bp} onClick={() => void go()}>{ask.kind === "backup" ? "Download" : "Restore"}</Button><Button size="sm" variant="secondary" onClick={() => setAsk(null)}>Cancel</Button></div>
          </div>
        )}
      </div>
      <div>{open === "new" ? <NewBill v={v} done={async (id) => { await reload(); setOpen(id); }} /> : sel ? <Result b={sel} mask={mask} onDelete={async () => { await v.deleteBill(sel.id); setOpen(null); await reload(); notify({ message: "Bill and its attachments deleted.", tone: "ok" }); }} /> : <div className="space-y-4"><p className="text-sm text-muted-foreground">Add a bill, or pick one on the left.</p><Visits bills={bills} mask={mask} onOpen={setOpen} /></div>}</div>
    </div>
  );
}

/** Bills from different providers for the same visit or stay, put together so their totals and repeats show in one place. */
function Visits({ bills, mask, onOpen }: { bills: WorkspaceBill[]; mask: boolean; onOpen: (id: string) => void }) {
  const byId = useMemo(() => new Map(bills.map((b) => [b.id, b])), [bills]);
  const eps = useMemo(() => groupEpisodes(bills.map((b) => ({ id: b.id, provider: b.provider, bill: b.bill, eob: b.eob }))).filter((e) => e.bills.length > 1), [bills]);
  if (!eps.length) return null;
  return (
    <section aria-label="Visits with more than one bill" className="space-y-2" data-testid="visits">
      <h2 className="font-heading text-base font-semibold">Visits with more than one bill</h2>
      {eps.map((ep) => {
        const f = (n: number) => fmt(n, ep.currency), found = auditEpisode(ep);
        return (
          <Card key={ep.id} className="space-y-2 p-3">
            <p className="text-sm font-medium">{ep.dates[0]}{ep.dates.length > 1 ? ` to ${ep.dates[ep.dates.length - 1]}` : ""} · {ep.bills.length} bills</p>
            <p className="num text-xs text-muted-foreground">Billed together {f(ep.billedMinor)}{ep.balanceKnown > 0 && <> · asked of you {f(ep.patientBalanceMinor)}{ep.balanceKnown < ep.bills.length ? ` (${ep.balanceKnown} of ${ep.bills.length} bills show a balance)` : ""}</>}</p>
            <ul className="flex flex-wrap gap-2">{ep.bills.map((b) => <li key={b.id}><Button size="sm" variant="secondary" onClick={() => onOpen(b.id)}>{mask && byId.get(b.id) ? redactPhi(byId.get(b.id)!.title, byId.get(b.id)!.phi) : b.provider}</Button></li>)}</ul>
            {found.map((x) => <div key={x.id} className="rounded-lg bg-muted p-2"><p className="text-sm font-medium">{x.title}{x.amountMinor > 0 && <span className="num ml-2 text-bad">{f(x.amountMinor)}</span>}</p><ul className="text-xs text-muted-foreground">{x.proof.map((p) => <li key={p} className="num">{p}</li>)}</ul></div>)}
          </Card>
        );
      })}
    </section>
  );
}

function NewBill({ v, done }: { v: MedicalVault; done: (id: string) => Promise<void> }) {
  const [f, setF] = useState({ title: "", provider: "", currency: "USD", patient: "", dob: "", member: "", lines: "", eob: "", eobAdj: "", posted: "", estimate: "", balance: "", credited: "", admit: "", discharge: "" });
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    try {
      const cur = f.currency.toUpperCase(), id = crypto.randomUUID(), blobIds: string[] = [];
      const lines = parseBillLines(f.lines, cur);
      if (!f.title.trim() || !lines.length) throw new Error("Give the bill a title and paste at least one line.");
      const eobLines = f.eob.trim() ? parseEobLines(f.eob, cur) : [];
      const m = (s: string) => (s.trim() ? minorOf(s, cur) : undefined);
      const adjustments = f.eobAdj.trim() ? parseEobAdjustments(f.eobAdj, cur) : [], posted = f.posted.trim() ? parsePostedAdjustments(f.posted, cur) : [];
      if (adjustments.length && !eobLines.length) throw new Error("Add the EOB lines these adjustments belong to, or clear the adjustment lines.");
      const estimate = f.estimate.trim() ? parseEstimate(f.estimate, cur) : null;
      if (f.estimate.trim() && !estimate) throw new Error("The estimate needs a total, or rows like: code, amount, description.");
      if (file) { const bid = `${id}-file`; await v.putBlob(bid, new Uint8Array(await file.arrayBuffer()), file.type || "application/octet-stream"); blobIds.push(bid); }
      await v.putBill({
        id, title: f.title.trim(), provider: f.provider.trim() || "Provider", createdAt: today(), blobIds,
        bill: { currency: cur, lines, patientBalanceMinor: m(f.balance), insuranceCreditedMinor: m(f.credited), admitDate: f.admit || undefined, dischargeDate: f.discharge || undefined, text: f.lines, ...(posted.length ? { adjustmentLines: posted } : {}) },
        eob: eobLines.length ? { lines: eobLines, ...(adjustments.length ? { adjustments } : {}) } : undefined,
        ...(estimate ? { estimate } : {}),
        phi: { names: f.patient.trim() ? [f.patient.trim()] : [], birthDates: f.dob.trim() ? [f.dob.trim()] : [], ids: f.member.trim() ? [f.member.trim()] : [] },
      });
      await done(id);
    } catch (e) { setErr((e as Error).message); }
  };
  const area = "min-h-28 w-full rounded-xl border border-input bg-card p-3 font-mono text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
  return (
    <Card className="space-y-3 p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Title" htmlFor="mb-title"><input id="mb-title" className={fieldClass} value={f.title} onChange={set("title")} /></Field>
        <Field label="Provider" htmlFor="mb-prov"><input id="mb-prov" className={fieldClass} value={f.provider} onChange={set("provider")} /></Field>
        <Field label="Currency" htmlFor="mb-cur"><input id="mb-cur" className={fieldClass} value={f.currency} maxLength={3} onChange={set("currency")} /></Field>
        <Field label="Patient name" htmlFor="mb-pt" hint="Only used to hide it"><input id="mb-pt" autoComplete="off" className={fieldClass} value={f.patient} onChange={set("patient")} /></Field>
        <Field label="Date of birth" htmlFor="mb-dob" hint="As printed on the bill"><input id="mb-dob" autoComplete="off" className={fieldClass} value={f.dob} onChange={set("dob")} /></Field>
        <Field label="Member / policy ID" htmlFor="mb-mem"><input id="mb-mem" autoComplete="off" className={fieldClass} value={f.member} onChange={set("member")} /></Field>
      </div>
      <Field label="Provider bill lines" htmlFor="mb-lines" hint="One per row: code, modifier, date (YYYY-MM-DD), units, amount, description"><textarea id="mb-lines" className={area} value={f.lines} onChange={set("lines")} placeholder="73721,,2026-11-02,1,1200.00,MRI knee" /></Field>
      <Field label="EOB lines (optional)" htmlFor="mb-eob" hint="code, date, billed, allowed, insurer paid, you owe, description"><textarea id="mb-eob" className={area} value={f.eob} onChange={set("eob")} placeholder="73721,2026-11-02,1200.00,450.00,360.00,90.00,MRI knee" /></Field>
      <details className="rounded-lg p-3 ring-1 ring-border">
        <summary className="cursor-pointer text-sm font-medium">Estimate and split write-offs (optional)</summary>
        <div className="mt-3 space-y-3">
          <Field label="Good Faith Estimate or quote" htmlFor="mb-est" hint="One total, or rows: code, amount, description. A final bill $400 or more above a Good Faith Estimate can be disputed."><textarea id="mb-est" className={area} value={f.estimate} onChange={set("estimate")} placeholder="73721,1200.00,MRI knee" /></Field>
          <Field label="EOB adjustment lines" htmlFor="mb-eadj" hint="code, date, amount, reason. Repeat a code for each split adjustment; they are added up."><textarea id="mb-eadj" className={area} value={f.eobAdj} onChange={set("eobAdj")} placeholder={"73721,2026-11-02,300.00,network discount\n73721,2026-11-02,150.00,multiple procedure"} /></Field>
          <Field label="Write-offs the provider's statement posts" htmlFor="mb-padj" hint="code, date, amount, label. Leave empty if it shows only a total."><textarea id="mb-padj" className={area} value={f.posted} onChange={set("posted")} placeholder="73721,2026-11-02,300.00,insurance adjustment" /></Field>
        </div>
      </details>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Statement asks you for" htmlFor="mb-bal"><input id="mb-bal" inputMode="decimal" className={fieldClass} value={f.balance} onChange={set("balance")} /></Field>
        <Field label="Insurance credited" htmlFor="mb-cred"><input id="mb-cred" inputMode="decimal" className={fieldClass} value={f.credited} onChange={set("credited")} /></Field>
        <Field label="Admitted" htmlFor="mb-adm"><input id="mb-adm" type="date" className={fieldClass} value={f.admit} onChange={set("admit")} /></Field>
        <Field label="Discharged" htmlFor="mb-dis"><input id="mb-dis" type="date" className={fieldClass} value={f.discharge} onChange={set("discharge")} /></Field>
      </div>
      <Field label="Attach the bill (PDF or photo, encrypted)" htmlFor="mb-file"><input id="mb-file" type="file" accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
      {err && <p role="alert" className="text-sm text-bad">{err}</p>}
      <Button variant="primary" onClick={() => void save()}>Save encrypted</Button>
    </Card>
  );
}

function Result({ b, mask, onDelete }: { b: WorkspaceBill; mask: boolean; onDelete: () => Promise<void> }) {
  const [confirm, setConfirm] = useState<string | null>(null);
  const r = useMemo(() => runMedicalAudit(b.bill, b.eob, [], b.estimate), [b]);
  const cur = b.bill.currency, f = (n: number) => fmt(n, cur), show = (s: string) => (mask ? redactPhi(s, b.phi) : s);
  // Bill and EOB lines that might be the same service, but not clearly enough to take for granted.
  const unsure = linkRecords(b.bill.lines.map(fromProviderLine), (b.eob?.lines ?? []).map(fromEobLine)).filter((l) => l.region === "review")
    .flatMap((l) => { const mine = b.bill.lines.find((x) => x.id === l.leftId), theirs = b.eob?.lines.find((x) => x.id === l.rightId); return mine && theirs ? [{ mine, theirs }] : []; });
  // Letters and exports are always masked; the person fills their own details in before sending.
  const ctx = { provider: b.provider, currency: cur, today: today(), phi: b.phi, patientName: b.phi.names?.[0] };
  const copy = async (t: string) => { await copySensitive(t); notify({ message: "Copied. The clipboard clears in a minute.", tone: "ok" }); };
  return (
    <div className="space-y-4">
      <Card className="space-y-2 p-4">
        <h2 className="font-heading text-lg font-semibold">{show(b.title)}</h2>
        {r.summary.vague && <div className="rounded-lg bg-muted p-3 text-sm"><p className="font-medium">This looks like a summary bill, not an itemized one.</p><ul className="list-disc pl-5">{r.summary.reasons.map((x) => <li key={x}>{x}</li>)}</ul><Button className="mt-2" size="sm" variant="primary" onClick={() => void copy(itemizedBillRequest(ctx))}>Copy request for an itemized bill</Button></div>}
        <p className="text-sm text-muted-foreground">{r.findings.length} finding{r.findings.length === 1 ? "" : "s"}. {r.statementMinor > 0 && <>Asked beyond the EOB: <span className="num font-medium text-foreground">{f(r.statementMinor)}</span>. </>}{r.linesMinor > 0 && <>Itemized lines questioned: <span className="num font-medium text-foreground">{f(r.linesMinor)}</span>. </>}{r.statementMinor > 0 && r.linesMinor > 0 && "These can overlap, so they are not added."}</p>
      </Card>
      {unsure.length > 0 && (
        <Card className="space-y-1 p-3">
          <p className="text-sm font-medium">Check these are the same service</p>
          <ul className="text-xs text-muted-foreground">{unsure.map((p) => <li key={p.mine.id} className="num">Bill: {show(p.mine.description)} {f(p.mine.amountMinor)} · EOB: {show(p.theirs.label)} {f(p.theirs.billedMinor)}</li>)}</ul>
        </Card>
      )}
      <ul className="space-y-2">{r.findings.map((x) => (
        <li key={x.id}><Card className="space-y-1 p-3"><p className="text-sm font-medium">{show(x.title)}{x.amountMinor > 0 && <span className="num ml-2 text-bad">{f(x.amountMinor)}</span>}</p><ul className="text-xs text-muted-foreground">{x.proof.map((p) => <li key={p} className="num">{show(p)}</li>)}</ul></Card></li>))}</ul>
      {r.findings.some((x) => x.amountMinor > 0) && (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => void copy(medicalDisputeLetter(r.findings, ctx))}>Copy dispute letter</Button>
          <Button variant="secondary" onClick={() => void copy(itemizedBillRequest(ctx))}>Copy itemized-bill request</Button>
          <Button variant="secondary" onClick={() => { if (confirm !== b.id + ":csv") return setConfirm(b.id + ":csv"); setConfirm(null); downloadBlob(medicalWorkpaperCsv(r.findings, { currency: cur, phi: b.phi }), `medical-workpaper-${today()}.csv`, "text/csv"); }}>{confirm === b.id + ":csv" ? "Download unencrypted file" : "Workpaper (names hidden)"}</Button>
        </div>
      )}
      {confirm === b.id + ":csv" && <p role="alert" className="text-sm text-muted-foreground">This file is not encrypted. Names are hidden, but procedure codes, dates and amounts are still health information. Keep it somewhere private.</p>}
      {confirm === b.id + ":delete" ? (
        <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-bad">Delete this bill and its attachments? This cannot be undone.</span><Button size="sm" variant="danger" onClick={() => void onDelete().catch((e: Error) => notify({ message: e.message, tone: "bad" }))}>Delete bill</Button><Button size="sm" variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button></div>
      ) : <Button size="sm" variant="secondary" onClick={() => setConfirm(b.id + ":delete")}>Delete this bill…</Button>}
    </div>
  );
}
