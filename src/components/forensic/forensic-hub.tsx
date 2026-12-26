"use client";
import { fmtDate } from "@/lib/format";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, Disclosure, PageHeader, Pill, fieldClass } from "@/components/ui";
import { useAudited } from "@/lib/data/hooks";
import { actions } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { downloadBlob } from "@/lib/download";
import { auditAllContracts } from "@/lib/forensic/contract-audit";
import { compareEntities, loadEntities } from "@/lib/forensic/cross-entity";
import { buildDossier, dossierHtml, dossierJson, thresholdFor } from "@/lib/forensic/dossier";
import { show } from "@/lib/forensic/money";
import { blocksPayment, reviewState, scanRails } from "@/lib/forensic/rail-signals";
import { bandsText, capsText, parseBands, parseCaps } from "@/lib/forensic/terms-text";
import type { AppState, Vendor } from "@/lib/types";

const noop = () => () => {};
function ClientOnly({ children }: { children: ReactNode }) { return useSyncExternalStore(noop, () => true, () => false) ? <>{children}</> : null; }
const sevTone = (s: string) => (s === "high" ? "bad" : "warn") as "bad" | "warn";

/** Forensic review: contract limits, payment-rail signals, cross-entity checks and the clawback dossier. Everything is computed and kept in this browser. */
export function ForensicHub() { return <ClientOnly><Hub /></ClientOnly>; }

function Hub() {
  const { state, audits } = useAudited();
  const breaches = useMemo(() => auditAllContracts(state.vendors, state.forensic?.terms, state.invoices), [state]);
  const rails = useMemo(() => scanRails(state.invoices, state.vendors, { baselines: state.ap?.payeeBaselines, forensic: state.forensic, only: (i) => i.date >= `${Number(today().slice(0, 4)) - 1}-01-01` }), [state]);
  const railList = Object.values(rails).filter((r) => r.requiresReview).sort((a, b) => b.score - a.score);
  const entities = useMemo(() => (typeof window === "undefined" ? null : loadEntities(window.localStorage, state)), [state]);
  const cross = useMemo(() => (entities && entities.entities.length > 1 ? compareEntities(entities.entities, { limits: state.forensic?.thresholds }) : []), [entities, state.forensic?.thresholds]);
  const findings = useMemo(() => Object.values(audits).flatMap((a) => a.findings.filter((f) => state.decisions[f.id] !== "dismissed")), [audits, state.decisions]);
  const dossier = useMemo(() => buildDossier({ state, today: today(), breaches, cross, rails, findings, entities: entities?.entities }), [state, breaches, cross, rails, findings, entities]);
  const open = railList.filter((r) => reviewState(r, state.forensic?.reviews?.[r.invoiceId]) !== "cleared").length;

  return (
    <div className="space-y-4">
      <PageHeader title="Forensic review" description="Contract limits, payment-rail signals, cross-entity checks and a clawback dossier. Computed here; nothing leaves this browser." />
      <Disclosure title="Contract limits" subtitle="Bills that break a ceiling, an escalation limit or a notice window" aside={<Pill tone={breaches.length ? "warn" : "neutral"}>{breaches.length}</Pill>} defaultOpen={breaches.length > 0}>
        <ContractSection state={state} breaches={breaches} />
      </Disclosure>
      <Disclosure title="Payment-rail signals" subtitle="Changed accounts, odd bills, split bills. A person decides before anything is paid." aside={<Pill tone={open ? "bad" : "neutral"}>{open ? `${open} to review` : railList.length}</Pill>} defaultOpen={open > 0}>
        <RailSection state={state} list={railList} />
      </Disclosure>
      <Disclosure title="Across entities" subtitle="Duplicate charges, price gaps and split billing between your workspaces" aside={<Pill tone={cross.length ? "warn" : "neutral"}>{cross.length}</Pill>} defaultOpen={cross.length > 0}>
        <CrossSection state={state} cross={cross} skipped={entities?.skipped ?? []} count={entities?.entities.length ?? 1} />
      </Disclosure>
      <Disclosure title="Clawback dossier" subtitle="One audit-ready record per high-value discrepancy" aside={<Pill tone={dossier.items.length ? "primary" : "neutral"}>{dossier.items.length}</Pill>}>
        <DossierSection state={state} dossier={dossier} />
      </Disclosure>
    </div>
  );
}

function ContractSection({ state, breaches }: { state: AppState; breaches: ReturnType<typeof auditAllContracts> }) {
  const [vendorId, setVendorId] = useState("");
  const vendors = state.vendors.filter((v) => state.invoices.some((i) => i.vendorId === v.id));
  return (
    <div className="space-y-4">
      {breaches.length === 0 && <p className="text-sm text-muted-foreground">No bill breaks a limit you entered. Limits you have not entered are never checked.</p>}
      <ul className="divide-y divide-border/60">
        {breaches.slice(0, 50).map((b) => {
          const inv = state.invoices.find((i) => i.id === b.invoiceId);
          return (
            <li key={b.id} className="space-y-1 py-3 text-sm">
              <p className="flex flex-wrap items-center gap-2 font-medium break-words">{b.title} <Pill tone={sevTone(b.severity)}>{BigInt(b.overMinor) > BigInt(0) ? `over by ${show(BigInt(b.overMinor), b.currency)}` : "check"}</Pill></p>
              <p className="text-muted-foreground break-words">{inv?.vendorName} · bill {inv?.number} · {inv?.date}. {b.detail}</p>
              <p className="text-xs text-muted-foreground break-words">Baseline: {b.baseline.text}</p>
            </li>
          );
        })}
      </ul>
      <div className="space-y-2">
        <label className="block text-sm font-medium">Set limits for a vendor
          <select className={`${fieldClass} mt-1.5`} value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
            <option value="">Choose a vendor…</option>
            {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
        {vendorId && <TermsEditor key={vendorId} state={state} vendor={vendors.find((v) => v.id === vendorId)!} />}
      </div>
    </div>
  );
}

function TermsEditor({ state, vendor }: { state: AppState; vendor: Vendor }) {
  const t = state.forensic?.terms?.[vendor.id];
  const currency = t?.currency ?? state.invoices.find((i) => i.vendorId === vendor.id)?.currency ?? state.settings.currency;
  const [caps, setCaps] = useState(capsText(t)), [bands, setBands] = useState(bandsText(t));
  const [esc, setEsc] = useState(t?.escalation?.maxPct ?? ""), [maxTotal, setMaxTotal] = useState(t?.maxInvoiceTotal ?? ""), [notice, setNotice] = useState(t?.noticeGivenOn ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  function save(e: React.FormEvent) {
    e.preventDefault();
    const c = parseCaps(caps), b = parseBands(bands);
    if (c.bad.length || b.bad.length) return setMsg({ ok: false, text: `Could not read: ${[...c.bad, ...b.bad].join("; ")}` });
    if (esc && !/^\d{1,3}(\.\d{1,2})?$/.test(esc)) return setMsg({ ok: false, text: "The escalation limit is a percentage such as 3 or 4.5." });
    if (maxTotal && !/^\d{1,12}(\.\d{1,2})?$/.test(maxTotal)) return setMsg({ ok: false, text: "The maximum per bill is an amount such as 5000 or 4999.50." });
    const next = { currency, ...(c.caps.length ? { caps: c.caps } : {}), ...(b.bands.length ? { bands: b.bands } : {}), ...(esc ? { escalation: { maxPct: esc } } : {}), ...(maxTotal ? { maxInvoiceTotal: maxTotal } : {}), ...(notice ? { noticeGivenOn: notice } : {}) };
    actions.setContractTerms(vendor.id, Object.keys(next).length > 1 ? next : null);
    setMsg({ ok: true, text: "Saved. Bills are checked against these limits." });
  }
  const area = `${fieldClass} mt-1.5 min-h-20 font-mono text-xs`;
  return (
    <form onSubmit={save} className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm font-medium">Price ceilings ({currency}, one per line)<textarea className={area} value={caps} onChange={(e) => setCaps(e.target.value)} placeholder="hosting = 0.10" /></label>
      <label className="text-sm font-medium">Volume bands (one per line)<textarea className={area} value={bands} onChange={(e) => setBands(e.target.value)} placeholder="hosting >= 1000 = 0.08" /></label>
      <label className="text-sm font-medium">Yearly price rise limit (%)<input inputMode="decimal" className={`${fieldClass} mt-1.5`} value={esc} onChange={(e) => setEsc(e.target.value)} placeholder="e.g. 3" /></label>
      <label className="text-sm font-medium">Most one bill may total<input inputMode="decimal" className={`${fieldClass} mt-1.5`} value={maxTotal} onChange={(e) => setMaxTotal(e.target.value)} placeholder="e.g. 5000" /></label>
      <label className="text-sm font-medium">Notice given on<input type="date" className={`${fieldClass} mt-1.5`} value={notice} onChange={(e) => setNotice(e.target.value)} /></label>
      <p className="text-xs text-muted-foreground sm:self-end">The renewal date and notice period come from the vendor page. Leave a box empty to skip that check.</p>
      <div className="flex items-center gap-3 sm:col-span-2"><Button type="submit" variant="primary" size="sm">Save limits</Button>{msg && <p role="status" className={msg.ok ? "text-sm text-ok" : "text-sm text-bad"}>{msg.text}</p>}</div>
    </form>
  );
}

function RailSection({ state, list }: { state: AppState; list: ReturnType<typeof scanRails>[string][] }) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const currencies = [...new Set(state.invoices.map((i) => i.currency))];
  return (
    <div className="space-y-4">
      {list.length === 0 && <p className="text-sm text-muted-foreground">No bill needs a review. A bill is flagged when its payment details change, it looks unlike the vendor&apos;s usual bills, it arrives off rhythm, or bills are split under your approval limit.</p>}
      <ul className="divide-y divide-border/60">
        {list.slice(0, 40).map((r) => {
          const inv = state.invoices.find((i) => i.id === r.invoiceId)!, review = state.forensic?.reviews?.[r.invoiceId], st = reviewState(r, review);
          return (
            <li key={r.invoiceId} className="space-y-2 py-3 text-sm">
              <p className="flex flex-wrap items-center gap-2 font-medium break-words">{inv.vendorName} · {inv.number} <Pill tone={r.level === "high" ? "bad" : "warn"}>score {r.score}</Pill>
                <Pill tone={st === "cleared" ? "ok" : st === "escalated" ? "bad" : "warn"}>{st === "cleared" ? "reviewed: cleared" : st === "escalated" ? "escalated: payment blocked" : blocksPayment(r, review) ? "needs review: payment blocked" : "review"}</Pill></p>
              <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{r.signals.map((s) => <li key={s.kind} className="break-words"><span className="text-foreground">{s.text}.</span> {s.evidence.join(" ")}</li>)}</ul>
              {st !== "cleared" && (
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input className={fieldClass} aria-label={`Note for ${inv.number}`} placeholder="How you checked (e.g. called the vendor on a known number)" maxLength={300} value={notes[r.invoiceId] ?? ""} onChange={(e) => setNotes({ ...notes, [r.invoiceId]: e.target.value })} />
                  <Button size="sm" variant="primary" onClick={() => actions.reviewRailSignals(r.invoiceId, r.sig, "cleared", notes[r.invoiceId])}>I checked: clear</Button>
                  {st !== "escalated" && <Button size="sm" onClick={() => actions.reviewRailSignals(r.invoiceId, r.sig, "escalated", notes[r.invoiceId])}>Escalate: keep blocked</Button>}
                </div>
              )}
              {review && review.sig === r.sig && <p className="text-xs text-muted-foreground">{review.decision === "cleared" ? "Cleared" : "Escalated"} on {fmtDate(review.on)}{review.note ? `: ${review.note}` : ""}. A change in these signals voids this review.</p>}
            </li>
          );
        })}
      </ul>
      {currencies.length > 0 && <LimitRow label="Approval limit (bills just under it, close together, are scored as split)" kind="thresholds" currencies={currencies} state={state} />}
    </div>
  );
}

function LimitRow({ label, kind, currencies, state }: { label: string; kind: "thresholds" | "highValue"; currencies: string[]; state: AppState }) {
  const [cur, setCur] = useState(currencies[0] ?? "EUR");
  const saved = state.forensic?.[kind]?.[cur] ?? "";
  const [val, setVal] = useState(saved);
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{label}</p>
      <div className="flex flex-wrap gap-2">
        <select className={`${fieldClass} w-24`} aria-label="Currency" value={cur} onChange={(e) => { setCur(e.target.value); setVal(state.forensic?.[kind]?.[e.target.value] ?? ""); }}>{currencies.map((c) => <option key={c}>{c}</option>)}</select>
        <input inputMode="decimal" className={`${fieldClass} w-40`} aria-label="Amount" placeholder={kind === "highValue" ? show(thresholdFor(state, cur), cur).split(" ")[0] : "e.g. 5000"} value={val} onChange={(e) => setVal(e.target.value)} />
        <Button size="sm" onClick={() => actions.setForensicLimit(kind, cur, val.trim() || null)}>Save</Button>
      </div>
    </div>
  );
}

function CrossSection({ state, cross, skipped, count }: { state: AppState; cross: ReturnType<typeof compareEntities>; skipped: { id: string; name: string; reason: string }[]; count: number }) {
  void state;
  return (
    <div className="space-y-3">
      {count < 2 && <p className="text-sm text-muted-foreground">Add a second workspace under Books and controls to compare entities. Workspaces stay in this browser; nothing is uploaded.</p>}
      {count >= 2 && cross.length === 0 && <p className="text-sm text-muted-foreground">No duplicate charge, price gap or split pattern across {count} workspaces.</p>}
      <ul className="divide-y divide-border/60">
        {cross.slice(0, 40).map((h) => (
          <li key={h.id} className="space-y-1 py-3 text-sm">
            <p className="flex flex-wrap items-center gap-2 font-medium break-words">{h.title} {BigInt(h.claimMinor) > BigInt(0) && <Pill tone="warn">{show(BigInt(h.claimMinor), h.currency)}</Pill>}</p>
            <p className="text-muted-foreground break-words">{h.detail}</p>
          </li>
        ))}
      </ul>
      {skipped.length > 0 && <p className="text-xs text-muted-foreground">Not compared: {skipped.map((s) => `${s.name} (${s.reason})`).join("; ")}.</p>}
    </div>
  );
}

function DossierSection({ state, dossier }: { state: AppState; dossier: ReturnType<typeof buildDossier> }) {
  const [redact, setRedact] = useState(false);
  const currencies = [...new Set(state.invoices.map((i) => i.currency))];
  const stamp = today();
  return (
    <div className="space-y-3">
      {dossier.items.length === 0 ? <p className="text-sm text-muted-foreground">No discrepancy has reached the high-value limit yet.</p> : (
        <ul className="divide-y divide-border/60 text-sm">
          {dossier.items.slice(0, 30).map((it) => (
            <li key={it.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="min-w-0 break-words">{it.title}<span className="block text-xs text-muted-foreground">{it.vendorName} · {it.status.replace("_", " ")}</span></span><span className="num font-medium">{show(BigInt(it.claimMinor), it.currency)}</span></li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" disabled={!dossier.items.length} onClick={() => { downloadBlob(dossierHtml(dossier, state, { redact }), `overbill-dossier-${stamp}.html`, "text/html"); }}>Download dossier</Button>
        <Button size="sm" disabled={!dossier.items.length} onClick={() => downloadBlob(dossierJson(dossier, redact ? state : undefined), `overbill-dossier-${redact ? "redacted-" : ""}${stamp}.json`, "application/json")}>Download data (JSON)</Button>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={redact} onChange={(e) => setRedact(e.target.checked)} /> Hide names and numbers</label>
      </div>
      <LimitRow label="Claim size that counts as high-value (default 500)" kind="highValue" currencies={currencies.length ? currencies : [state.settings.currency]} state={state} />
    </div>
  );
}
