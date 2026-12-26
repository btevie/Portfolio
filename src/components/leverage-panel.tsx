"use client";
import { fmtDate } from "@/lib/format";
import { senderName } from "@/lib/sender";
import { useEffect, useMemo, useState } from "react";
import { actions } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { copySensitive } from "@/lib/clipboard";
import { downloadBlob } from "@/lib/download";
import { D, formatMoney, str2 } from "@/lib/audit/money";
import { contractPatch, earlyTerminationCents, monthsRemaining, priceHikeExit, scanContract, type ContractScan } from "@/lib/audit/contractScanner";
import { auditVat, buildVatCorrectionRequest, COUNTRY_RATES, RATES_AS_OF, ratesStale } from "@/lib/audit/vatAuditor";
import { seatFindings, seatHistories, duplicateAcrossVendors } from "@/lib/audit/seatHunter";
import { benchmark, cardFor, exportCards, ownRateEvidence, ownRateLines, parseCards, pushbackLines } from "@/lib/audit/rateCards";
import { MILESTONE_LABEL, milestonesFor, verifyContent, verifyTimeline, type MilestoneKind } from "@/lib/audit/evidenceTimeline";
import { checkSeal, keyFingerprint } from "@/lib/audit/evidenceSeal";
import { logMilestone, sealTimeline, useLeverage, useRateCards, useSeals, useTimeline, type SealResult } from "@/lib/leverage-store";
import { Button, Card, Disclosure, fieldClass, Pill } from "@/components/ui";
import type { Invoice, Vendor } from "@/lib/types";

const money = (c: number, cur: string) => formatMoney(str2(D(c).div(100)), cur);
const Note = ({ children }: { children: React.ReactNode }) => <p className="text-xs text-muted-foreground">{children}</p>;

/** Vendor page: the contract scan, seats, benchmark and evidence timeline for one vendor. */
export function VendorLeverage({ vendor }: { vendor: Vendor }) {
  return (
    <div className="space-y-4" data-testid="vendor-leverage">
      <ContractScanCard vendor={vendor} />
      <SeatCard vendor={vendor} />
      <BenchmarkCard vendor={vendor} />
      <TimelineCard vendorId={vendor.id} title="Evidence timeline" />
    </div>
  );
}

function ContractScanCard({ vendor }: { vendor: Vendor }) {
  const [text, setText] = useState("");
  const [scan, setScan] = useState<ContractScan | null>(null);
  const [msg, setMsg] = useState("");
  const [hike, setHike] = useState({ announcedOn: "", effectiveOn: "" });
  const state = useAppState();
  const monthly = useMemo(() => { const last = [...state.invoices].filter((i) => i.vendorId === vendor.id && !i.isCredit).sort((a, b) => b.date.localeCompare(a.date))[0]; return last ? Math.round(D(last.total).times(100).toNumber()) : null; }, [state.invoices, vendor.id]);
  const et = scan?.earlyTermination?.value;
  const left = scan?.renewalDate ? monthsRemaining(today(), scan.renewalDate) : 0;
  const exit = scan && hike.announcedOn && hike.effectiveOn ? priceHikeExit(scan, hike) : null;
  const apply = () => {
    if (!scan) return;
    const patch = contractPatch(scan);
    if (!Object.keys(patch).length) return setMsg("Nothing to save: no renewal date, notice or cap was found.");
    actions.updateVendor(vendor.id, { contract: { ...vendor.contract, ...patch } });
    setMsg(`Saved to the contract${patch.renewalDate ? `: renewal ${fmtDate(patch.renewalDate)}${scan.cancelBy ? `, cancel by ${fmtDate(scan.cancelBy)}` : ""}` : ""}. The renewal countdown now uses it.`);
  };
  return (
    <Disclosure title="Contract and terms scanner" subtitle="Paste the terms: lock-in, auto-renewal, notice, exit fee and price-rise clauses">
      <div className="space-y-3">
        <textarea aria-label="Contract or terms text" className={`${fieldClass} h-36 py-2`} value={text} onChange={(e) => { setText(e.target.value); setScan(null); }} placeholder="Paste the contract or terms and conditions (English or Dutch). It stays in this browser." maxLength={60000} />
        <Button onClick={() => { setScan(scanContract(text)); setMsg(""); }} disabled={!text.trim()} title={!text.trim() ? "Paste the contract text first" : undefined}>Scan for gotchas</Button>
        {scan && (scan.gotchas.length === 0 && !scan.renewalDate && !scan.notice ? <p role="status" className="text-sm">No lock-in, renewal, notice or price clause recognised. That does not mean there are none: read the document.</p> : (
          <div className="space-y-3 text-sm">
            <ul className="space-y-2">{scan.gotchas.map((g) => <li key={g.id}><Pill tone={g.severity === "high" ? "bad" : "warn"}>{g.severity}</Pill> <span className="font-medium">{g.title}</span><span className="block text-xs text-muted-foreground">{g.detail}</span></li>)}</ul>
            <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
              {scan.renewalDate && <><dt className="text-muted-foreground">Renewal date</dt><dd className="num">{fmtDate(scan.renewalDate)}</dd></>}
              {scan.cancelBy && <><dt className="text-muted-foreground">Cancel by</dt><dd className="num font-semibold">{scan.cancelBy}</dd></>}
              {scan.lockInMonths && <><dt className="text-muted-foreground">Lock-in</dt><dd>{scan.lockInMonths.value} months</dd></>}
              {et && <><dt className="text-muted-foreground">Leaving early today</dt><dd className="num">{(() => { const c = earlyTerminationCents(et, monthly, left); return c === null ? "needs a monthly fee" : `${money(c, state.settings.currency)} (${left} months left)`; })()}</dd></>}
            </dl>
            {scan.priceHike && <div className="rounded-lg border border-line p-3">
              <p className="font-medium">A price rise was announced?</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2"><label className="text-xs text-muted-foreground">Announced on<input type="date" className={fieldClass} value={hike.announcedOn} onChange={(e) => setHike({ ...hike, announcedOn: e.target.value })} /></label><label className="text-xs text-muted-foreground">Takes effect on<input type="date" className={fieldClass} value={hike.effectiveOn} onChange={(e) => setHike({ ...hike, effectiveOn: e.target.value })} /></label></div>
              {exit && <p role="status" className="mt-2">{exit.message}</p>}
            </div>}
            <div className="flex flex-wrap items-center gap-3"><Button variant="primary" onClick={apply}>Save dates to the contract</Button>{msg && <span role="status" className="text-sm text-ok">{msg}</span>}</div>
            {scan.conflicts.length > 0 && <p role="alert" className="text-sm text-warn">{scan.conflicts.join(" ")}</p>}
            {scan.notFound.length > 0 && <Note>Looked for and not recognised: {scan.notFound.join(", ")}. A missing clause here may only mean it is worded differently.</Note>}
            <Note>Read from your text, with the sentence each term came from. This is not legal advice: confirm anything that costs money.</Note>
          </div>
        ))}
      </div>
    </Disclosure>
  );
}

function SeatCard({ vendor }: { vendor: Vendor }) {
  const state = useAppState();
  const [prefs, setPrefs] = useLeverage();
  const h = useMemo(() => seatHistories(state.invoices).find((x) => x.vendorId === vendor.id), [state.invoices, vendor.id]);
  const dup = useMemo(() => duplicateAcrossVendors(state.invoices).filter((d) => d.vendorA === vendor.name || d.vendorB === vendor.name), [state.invoices, vendor.name]);
  const active = prefs.activeSeats[vendor.id];
  const found = h ? seatFindings(h, active) : [];
  if (!h && !dup.length) return null;
  return (
    <Disclosure title="Seats and duplicate accounts" subtitle={found.length || dup.length ? `${found.length + dup.length} to look at` : "Seat counts across your bills"}>
      <div className="space-y-3 text-sm">
        {h && <>
          <p className="num text-muted-foreground">{h.points.map((p) => p.seats).join(" → ")} seats over {h.points.length} bills</p>
          <label className="block max-w-xs text-xs text-muted-foreground">Seats actually in use now (optional)<input inputMode="numeric" className={fieldClass} defaultValue={active ?? ""} onBlur={(e) => { const v = e.target.value.trim(); const next = { ...prefs, activeSeats: { ...prefs.activeSeats } }; if (/^\d{1,6}$/.test(v)) next.activeSeats[vendor.id] = Number(v); else delete next.activeSeats[vendor.id]; setPrefs(next); }} /></label>
        </>}
        <ul className="space-y-2">{found.map((f) => <li key={f.id}><span className="font-medium">{f.title}</span>{f.yearlyCents > 0 && <span className="num ml-2 font-semibold">{money(f.yearlyCents, h!.currency)} a year</span>}<span className="block text-xs text-muted-foreground">{f.detail}</span></li>)}
          {dup.map((d) => <li key={`${d.dates.join()}${d.description}`}><span className="font-medium">&quot;{d.description}&quot; billed under {d.vendorA} and {d.vendorB}</span><span className="block text-xs text-muted-foreground">{money(d.amountCents, state.settings.currency)} on {d.dates[0]} and again on {d.dates[1]}.</span></li>)}</ul>
        {!found.length && !dup.length && <p className="text-muted-foreground">Nothing odd in the seat counts. Enter the seats in use to see idle ones.</p>}
      </div>
    </Disclosure>
  );
}

function BenchmarkCard({ vendor }: { vendor: Vendor }) {
  const state = useAppState();
  const { user, save } = useRateCards();
  const [msg, setMsg] = useState("");
  const card = cardFor(vendor.name, vendor.category, user);
  const allBills = useMemo(() => state.invoices.filter((i) => i.vendorId === vendor.id && !i.isCredit), [state.invoices, vendor.id]);
  const cur = allBills[allBills.length - 1]?.currency ?? state.settings.currency;
  const bills = useMemo(() => allBills.filter((i) => i.currency === cur), [allBills, cur]); // one currency only: never add euros to dollars
  const yearly = useMemo(() => { const net = bills.reduce((a, i) => a.plus(D(i.total)), D(0)); const t = bills.map((i) => Date.parse(i.date)).filter(Number.isFinite); if (bills.length < 2 || !t.length) return 0; const span = (Math.max(...t) - Math.min(...t)) / 86_400_000 + 30; return Math.round(net.times(36500).div(span).toNumber()); }, [bills]);
  const own = useMemo(() => ownRateLines(ownRateEvidence(state.invoices, vendor.id), cur), [state.invoices, vendor.id, cur]);
  const [lo, setLo] = useState(card ? String(card.discountMinPct) : ""), [hi, setHi] = useState(card ? String(card.discountMaxPct) : ""); // start from the typical range for this kind of vendor
  return (
    <Disclosure title="Rate-card benchmark" subtitle="Typical discount, notice and dispute route for this kind of vendor">
      <div className="space-y-3 text-sm">
        {own.length > 0 && <div><p className="font-medium">From your own bills</p><ul className="list-disc space-y-1 pl-5">{own.map((l) => <li key={l}>{l}</li>)}</ul></div>}
        {card ? <>
          <p>{card.source === "builtin" ? "Rule of thumb" : "Your card"} for {card.vendor ?? card.category}: <span className="num font-semibold">{card.discountMinPct}–{card.discountMaxPct}%</span> off{card.noticeDays !== undefined && <>, notice about {card.noticeDays} days</>}.</p>
          {yearly > 0 ? <ul className="list-disc space-y-1 pl-5">{pushbackLines(benchmark(card, yearly), cur).map((l) => <li key={l}>{l}</li>)}</ul> : <Note>Add two or more bills in the same currency to turn this into targets.</Note>}
          {card.note && <Note>{card.note}</Note>}
        </> : <p className="text-muted-foreground">No card for this kind of vendor yet. Add your own below.</p>}
        <div className="grid grid-cols-2 gap-2 sm:max-w-sm"><label className="text-xs text-muted-foreground">My low %<input inputMode="decimal" className={fieldClass} value={lo} onChange={(e) => setLo(e.target.value)} /></label><label className="text-xs text-muted-foreground">My high %<input inputMode="decimal" className={fieldClass} value={hi} onChange={(e) => setHi(e.target.value)} /></label></div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => { const c = parseCards(JSON.stringify([{ id: `u-${vendor.id}`, vendor: vendor.name, discountMinPct: lo, discountMaxPct: hi }])); if (!c.cards.length) return setMsg("Enter two percentages, low first."); save([...user.filter((x) => x.id !== c.cards[0].id), c.cards[0]]); setMsg("Saved for this vendor."); }}>Save my card</Button>
          <Button onClick={() => downloadBlob(exportCards(user), "overbill-rate-cards.json", "application/json")}>Export cards</Button>
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-input px-4 text-sm font-medium">Import cards<input type="file" accept=".json,application/json" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f || f.size > 200_000) return; const r = parseCards(await f.text()); const ids = new Set(r.cards.map((c) => c.id)); save([...user.filter((c) => !ids.has(c.id)), ...r.cards]); setMsg(`Imported ${r.cards.length} card${r.cards.length === 1 ? "" : "s"}${r.rejected ? `, skipped ${r.rejected} that did not pass the check` : ""}.`); }} /></label>
        </div>
        {msg && <p role="status" className="text-xs text-ok">{msg}</p>}
        <Note>Cards hold percentages and notice periods only, never your names, amounts or account numbers. Anything that looks like an IBAN or card number is refused.</Note>
      </div>
    </Disclosure>
  );
}

const KINDS: MilestoneKind[] = ["vendor_promise", "dispute_sent", "cancellation_logged", "note"];

export function TimelineCard({ vendorId, invoiceId, title }: { vendorId: string; invoiceId?: string; title: string }) {
  const log = useTimeline();
  const mine = useMemo(() => milestonesFor(log, { vendorId, invoiceId }), [log, vendorId, invoiceId]);
  const [check, setCheck] = useState<{ chain: number; content: number } | null>(null);
  const [kind, setKind] = useState<MilestoneKind>("vendor_promise");
  const [summary, setSummary] = useState(""), [ref, setRef] = useState(""), [by, setBy] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => { let live = true; void Promise.all([verifyTimeline(log), verifyContent(log)]).then(([chain, content]) => { if (live) setCheck({ chain, content }); }); return () => { live = false; }; }, [log]);
  const ok = check && check.chain === -1 && check.content === -1;
  const seals = useSeals();
  const [results, setResults] = useState<Record<string, { r: SealResult; fp: string }>>({});
  useEffect(() => { let live = true; void Promise.all(seals.map(async (s) => [s.signature, { r: await checkSeal(s, log), fp: await keyFingerprint(s.publicKey) }] as const)).then((x) => { if (live) setResults(Object.fromEntries(x)); }); return () => { live = false; }; }, [seals, log]);
  const [sealMsg, setSealMsg] = useState("");
  async function add(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    try { await logMilestone({ kind, vendorId, ...(invoiceId ? { invoiceId } : {}), summary, ...(ref.trim() ? { reference: ref.trim().slice(0, 80) } : {}), ...(kind === "vendor_promise" && by ? { promisedBy: by } : {}) }); setSummary(""); setRef(""); setBy(""); } catch (x) { setErr(x instanceof Error ? x.message : "Could not record."); }
  }
  return (
    <Disclosure title={title} subtitle={`${mine.length} recorded step${mine.length === 1 ? "" : "s"}, hash-chained on this device`} aside={check && log.length > 0 ? <Pill tone={ok ? "ok" : "bad"}>{ok ? "Chain intact" : `Broken at step ${Math.max(check.chain, check.content) + 1}`}</Pill> : undefined}>
      <div className="space-y-3 text-sm">
        <form onSubmit={add} className="grid gap-2 sm:grid-cols-2">
          <label className="text-xs text-muted-foreground">What happened<select className={fieldClass} value={kind} onChange={(e) => setKind(e.target.value as MilestoneKind)}>{KINDS.map((k) => <option key={k} value={k}>{MILESTONE_LABEL[k]}</option>)}</select></label>
          <label className="text-xs text-muted-foreground">Reference (ticket, credit note)<input className={fieldClass} value={ref} onChange={(e) => setRef(e.target.value)} maxLength={80} /></label>
          <label className="text-xs text-muted-foreground sm:col-span-2">Details<textarea className={`${fieldClass} h-20 py-2`} value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={1000} /></label>
          {kind === "vendor_promise" && <label className="text-xs text-muted-foreground">Promised by<input type="date" className={fieldClass} value={by} onChange={(e) => setBy(e.target.value)} /></label>}
          <div className="flex items-center gap-3 sm:col-span-2"><Button type="submit" variant="primary">Record</Button>{err && <span role="alert" className="text-sm text-bad">{err}</span>}</div>
        </form>
        <ol className="space-y-2">{mine.map((e) => <li key={e.hash} className="rounded-lg border border-line p-3"><span className="font-medium">{MILESTONE_LABEL[e.event.kind as MilestoneKind] ?? "Step"}</span> <span className="num text-xs text-muted-foreground">{e.at.slice(0, 16).replace("T", " ")} UTC</span><span className="block">{String(e.event.summary)}</span><span className="num block break-all text-xs text-muted-foreground">sha256 {e.hash}</span></li>)}</ol>
        {log.length > 0 && <div className="flex flex-wrap gap-2">
          <Button onClick={() => downloadBlob(JSON.stringify({ timeline: log, seals }, null, 2), "overbill-evidence-timeline.json", "application/json")}>Export timeline</Button>
          <Button onClick={async () => { try { const s = await sealTimeline(); setSealMsg(`Sealed ${s.length} steps. Keep this head hash outside this browser to fix the date: ${s.head}`); } catch (e) { setSealMsg(e instanceof Error ? e.message : "Could not seal."); } }}>Seal with this device&apos;s key</Button>
          <Button onClick={() => { void copySensitive(log[log.length - 1].hash); setSealMsg("Chain head copied. Email it to yourself or print it: that fixes the date outside this browser."); }}>Copy chain head</Button>
        </div>}
        {sealMsg && <p role="status" className="break-all text-xs text-ok">{sealMsg}</p>}
        {seals.length > 0 && <ul className="space-y-1 text-xs">{[...seals].reverse().slice(0, 5).map((s) => { const r = results[s.signature]; return <li key={s.signature}><Pill tone={r?.r === "valid" ? "ok" : r ? "bad" : "neutral"}>{r ? (r.r === "valid" ? "Seal valid" : r.r === "chain-changed" ? "Chain changed since sealing" : "Bad signature") : "Checking"}</Pill> <span className="num">{s.at.slice(0, 16).replace("T", " ")} UTC · {s.length} steps · key {r?.fp ?? "…"}</span></li>; })}</ul>}
        <Note>Each entry commits to the one before it, so changing or removing a step breaks every hash after it. A seal adds a signature from a key that never leaves this device: it shows this device vouched for exactly this chain. It does not name a person and cannot prove the date to others; the copied chain head, kept outside the browser, does that.</Note>
      </div>
    </Disclosure>
  );
}

const COUNTRIES = Object.keys(COUNTRY_RATES);

/** Invoice page: VAT and reverse-charge checks with a ready corrected-invoice and credit-note request. */
export function InvoiceVat({ inv }: { inv: Invoice }) {
  const state = useAppState();
  const [prefs, setPrefs] = useLeverage();
  const supplier = prefs.supplierCountry[inv.vendorId] ?? "";
  const override = prefs.rateOverrides[supplier];
  const findings = useMemo(() => (supplier ? auditVat(inv, { supplierCountry: supplier, buyerCountry: prefs.buyerCountry, buyerVatId: prefs.buyerVatId, rateOverride: override }) : []), [inv, supplier, prefs.buyerCountry, prefs.buyerVatId, override]);
  const req = useMemo(() => (findings.length ? buildVatCorrectionRequest(inv, findings, { sender: senderName(state.user), buyerVatId: prefs.buyerVatId, buyerCountry: prefs.buyerCountry, supplierCountry: supplier }) : null), [findings, inv, state.user, prefs.buyerVatId, prefs.buyerCountry, supplier]);
  const builtin = COUNTRY_RATES[supplier] ? [COUNTRY_RATES[supplier].standard, ...COUNTRY_RATES[supplier].reduced] : [];
  const [copied, setCopied] = useState(false);
  const sel = (label: string, value: string, on: (v: string) => void) => <label className="text-xs text-muted-foreground">{label}<select className={fieldClass} value={value} onChange={(e) => on(e.target.value)}><option value="">Not set</option>{COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>;
  return (
    <Disclosure className="mb-4" title="VAT and reverse-charge check" subtitle={supplier ? `${findings.length} question${findings.length === 1 ? "" : "s"}` : "Tell Overbill where the vendor is based"}>
      <div className="space-y-3 text-sm">
        <div className="grid gap-2 sm:grid-cols-3">
          {sel("Vendor is based in", supplier, (v) => setPrefs({ ...prefs, supplierCountry: { ...prefs.supplierCountry, [inv.vendorId]: v } }))}
          {sel("You are based in", prefs.buyerCountry ?? "", (v) => setPrefs({ ...prefs, buyerCountry: v || undefined }))}
          <label className="text-xs text-muted-foreground">Your VAT ID (optional)<input className={fieldClass} defaultValue={prefs.buyerVatId ?? ""} onBlur={(e) => setPrefs({ ...prefs, buyerVatId: e.target.value.trim() || undefined })} placeholder="NL123456789B01" /></label>
        </div>
        {supplier && <label className="block text-xs text-muted-foreground">Usual VAT rates in {supplier} (%, comma separated){override?.length ? " · confirmed by you" : ` · built-in table checked ${RATES_AS_OF}${ratesStale(today()) ? ", over a year old: please confirm" : ""}`}
          <input key={`${supplier}-${override?.join()}`} className={fieldClass} defaultValue={(override?.length ? override : builtin).join(", ")} onBlur={(e) => { const r = e.target.value.split(/[,\s]+/).filter((x) => /^\d{1,2}(\.\d{1,2})?$/.test(x)).slice(0, 8); const next = { ...prefs, rateOverrides: { ...prefs.rateOverrides } }; if (r.length && r.join() !== builtin.join()) next.rateOverrides[supplier] = r; else delete next.rateOverrides[supplier]; setPrefs(next); }} /></label>}
        {supplier && findings.length === 0 && <p>No VAT problems found from the rates and VAT ID you gave. A VAT ID is only checked for its format, not against the official register.</p>}
        <ul className="space-y-2">{findings.map((f) => <li key={f.id}><span className="font-medium">{f.title}</span>{f.atRiskCents > 0 && <span className="num ml-2 font-semibold">{money(f.atRiskCents, inv.currency)}</span>}<span className="block text-xs text-muted-foreground">{f.detail}</span></li>)}</ul>
        {req && !("error" in req) && <div className="space-y-2">
          <textarea readOnly aria-label="Corrected bill and VAT credit note request" className={`${fieldClass} h-56 py-2 font-mono text-xs`} value={`Subject: ${req.subject}\n\n${req.body}`} />
          <div className="flex flex-wrap gap-2"><Button onClick={() => { void copySensitive(`Subject: ${req.subject}\n\n${req.body}`); setCopied(true); }}>{copied ? "Copied" : "Copy request"}</Button><Button onClick={() => { void logMilestone({ kind: "dispute_sent", vendorId: inv.vendorId, invoiceId: inv.id, summary: `Asked for a corrected bill and a VAT credit note of ${money(req.creditCents, inv.currency)}`, amountCents: req.creditCents, currency: inv.currency }); }}>Log as sent</Button></div>
        </div>}
      </div>
    </Disclosure>
  );
}

export function InvoiceTimeline({ inv }: { inv: Invoice }) {
  return <Card className="mb-4 p-0"><TimelineCard vendorId={inv.vendorId} invoiceId={inv.id} title="Evidence timeline for this bill" /></Card>;
}
