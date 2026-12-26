"use client";
import { fmtDate } from "@/lib/format";
import Link from "next/link";
import { useMemo, useState } from "react";
import { CalendarClock, History, Microscope, Phone } from "lucide-react";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/audit/money";
import { disputeClock, REGIMES, regimeById, type DisputeClock } from "@/lib/audit/domains/clocks";
import { DEFAULT_PREFS, parsePrefs, type DomainPrefs, type TelecomPrefs } from "@/lib/audit/domains/prefs";
import { billForensics, domainAudit } from "@/lib/audit/domains/portfolio";
import { domainsOf } from "@/lib/audit/domains/adapters";
import { fromCents, type DomainFinding } from "@/lib/audit/domains/types";
import { useAudited } from "@/lib/data/hooks";
import { today } from "@/lib/data/selectors";
import { setDomainForensics, useDomainForensicsRaw } from "@/lib/prefs";
import { setSearch } from "@/lib/search-intent";
import { Card, Disclosure, Pill } from "@/components/ui";
import type { Invoice } from "@/lib/types";

export function useDomainPrefs(): [DomainPrefs, (next: DomainPrefs) => void] {
  const raw = useDomainForensicsRaw();
  const prefs = useMemo(() => (raw ? parsePrefs(raw) : DEFAULT_PREFS), [raw]);
  return [prefs, (n) => setDomainForensics(JSON.stringify(n))];
}

const TONE = { open: "ok", closing: "warn", urgent: "bad", expired: "neutral" } as const;

/** Countdown badge: color and words, never color alone. */
export function ClockBadge({ clock, label }: { clock: DisputeClock | null; label: string }) {
  if (!clock) return null;
  return <span title={`${regimeById(clock.regime).label}: ${clock.status === "expired" ? "closed on" : "closes"} ${clock.deadline ? fmtDate(clock.deadline) : ""}`}><Pill tone={TONE[clock.status]}>{label} · {clock.badge}</Pill></span>;
}

const money = (cents: number, cur: string) => formatMoney(fromCents(cents), cur);

/** Home: recurring overcharges priced across every earlier bill, and the dispute clocks that are running. */
export function ForensicsHome() {
  const { state, audits } = useAudited();
  const [prefs] = useDomainPrefs();
  const day = today();
  const fx = useMemo(() => billForensics(state, audits, day, prefs), [state, audits, day, prefs]);
  const short = regimeById(prefs.shortWindow), long = regimeById(prefs.longWindow);
  const live = fx.clocks.filter((c) => c.short?.status !== "expired" || c.long?.status !== "expired");
  if (!fx.lookbacks.length && !live.length) return null;
  return (
    <section aria-labelledby="forensics-h" className="grid min-w-0 items-start gap-4 lg:grid-cols-2" data-testid="bill-forensics">
      <Card className="min-w-0 p-4 sm:p-5">
        <h2 id="forensics-h" className="flex items-center gap-2 text-lg font-semibold"><History className="size-5 text-muted-foreground" aria-hidden />Same mistake, earlier bills</h2>
        <p className="mt-1 text-xs text-muted-foreground">When a wrong rate or an unwanted fee shows up, Overbill scans every earlier bill from that vendor for the same line.</p>
        {fx.lookbacks.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">No recurring overcharge found across your bills.</p> : (
          <ul className="mt-3 divide-y divide-line">
            {fx.lookbacks.slice(0, 4).map((l) => {
              const w0 = l.windows[0], w1 = l.windows[1];
              return (
                <li key={l.rule.id} className="py-3">
                  <Link href="/invoices" onClick={() => setSearch("invoices", l.rule.vendorName)} className="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 truncate text-sm font-medium">{l.rule.vendorName}: {l.rule.label}</span>
                      <span className="num shrink-0 text-sm font-semibold">{money(l.totalCents, l.rule.currency)}</span>
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">Over {l.rows.length} bills, {l.rows[0].date} to {l.rows[l.rows.length - 1].date}. Refund lookback, not a promise.</span>
                    <span className="mt-1.5 flex flex-wrap gap-1.5">
                      {w0 && <Pill tone={w0.openCents ? "ok" : "neutral"}>{short.label}: {money(w0.openCents, l.rule.currency)} claimable</Pill>}
                      {w1 && <Pill tone={w1.openCents ? "ok" : "neutral"}>{long.label}: {money(w1.openCents, l.rule.currency)} claimable</Pill>}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <Card className="min-w-0 p-4 sm:p-5">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><CalendarClock className="size-5 text-muted-foreground" aria-hidden />Dispute clocks</h2>
        <p className="mt-1 text-xs text-muted-foreground">Bills with money at stake, nearest deadline first. Windows are typical defaults: confirm yours in the contract or with the regulator.</p>
        {live.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Every window on flagged bills has closed.</p> : (
          <ul className="mt-3 divide-y divide-line">
            {live.slice(0, 5).map((c) => (
              <li key={c.invoiceId} className="py-2.5">
                <Link href={`/invoices/${c.invoiceId}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="min-w-0"><span className="block truncate text-sm font-medium">{c.vendorName}{c.number ? ` ${c.number}` : ""}</span><span className="num block text-xs text-muted-foreground">{money(c.atRiskCents, c.currency)} at stake · billed {fmtDate(c.date)}</span></span>
                  <span className="flex flex-wrap gap-1.5"><ClockBadge clock={c.short} label={short.days ? `${short.days}-day` : short.label} /><ClockBadge clock={c.long} label={long.years ? `${long.years}-year` : long.label} /></span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <WindowChoice />
      </Card>
    </section>
  );
}

function WindowChoice() {
  const [prefs, set] = useDomainPrefs();
  const sel = "min-h-11 rounded-md border border-input bg-background px-2 text-sm pointer-coarse:min-h-11";
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-line pt-3 text-xs text-muted-foreground">
      <label className="flex items-center gap-2">Short window
        <select className={sel} value={prefs.shortWindow} onChange={(e) => set({ ...prefs, shortWindow: e.target.value })}>{REGIMES.filter((r) => r.kind === "carrier").map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
      <label className="flex items-center gap-2">Long lookback
        <select className={sel} value={prefs.longWindow} onChange={(e) => set({ ...prefs, longWindow: e.target.value })}>{REGIMES.filter((r) => r.kind === "tariff").map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></label>
      <span className="basis-full">{regimeById(prefs.shortWindow).basis}</span>
    </div>
  );
}

const lines = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 40);

function TelecomSetup({ vendorId }: { vendorId: string }) {
  const [prefs, set] = useDomainPrefs();
  const t: TelecomPrefs = prefs.telecom[vendorId] ?? { disconnectedLines: [], activeLines: [], ownsEquipment: false, activeAddons: [] };
  const save = (p: Partial<TelecomPrefs>) => set({ ...prefs, telecom: { ...prefs.telecom, [vendorId]: { ...t, ...p } } });
  const [dis, setDis] = useState(t.disconnectedLines.join(", ")), [act, setAct] = useState(t.activeLines.join(", ")), [add, setAdd] = useState(t.activeAddons.join(", "));
  const inp = "min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm";
  return (
    <Disclosure className="mt-3 ring-1 ring-border" title={<span className="flex items-center gap-2"><Phone className="size-4" aria-hidden />Tell Overbill about this account</span>} subtitle="Stays in this browser. Sharpens ghost-line, equipment and add-on checks.">
      <div className="grid gap-3 text-sm">
        <label className="grid gap-1">Numbers you cancelled or ported out<input className={inp} value={dis} onChange={(e) => setDis(e.target.value)} onBlur={() => save({ disconnectedLines: lines(dis) })} placeholder="555 010 2233, 555 010 4411" /></label>
        <label className="grid gap-1">Numbers that are really on the account<input className={inp} value={act} onChange={(e) => setAct(e.target.value)} onBlur={() => save({ activeLines: lines(act) })} placeholder="555 010 9999" /></label>
        <label className="grid gap-1">Add-ons you have (names or codes)<input className={inp} value={add} onChange={(e) => setAdd(e.target.value)} onBlur={() => save({ activeAddons: lines(add) })} placeholder="SF22, Spam filter" /></label>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={t.ownsEquipment} onChange={(e) => save({ ownsEquipment: e.target.checked })} />I own my modem and router</label>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1">Included data (GB)<input className={inp} inputMode="decimal" defaultValue={t.includedGb ?? ""} onBlur={(e) => save({ includedGb: e.target.value.trim() || undefined })} /></label>
          <label className="grid gap-1">Overage per extra GB<input className={inp} inputMode="decimal" defaultValue={t.overageRatePerGb ?? ""} onBlur={(e) => save({ overageRatePerGb: e.target.value.trim() || undefined })} /></label>
        </div>
      </div>
    </Disclosure>
  );
}

const DOMAIN_LABEL = { utility: "Utilities and energy", telecom: "Telecom and internet", medical: "Medical and insurance EOB", einvoice: "E-invoice" } as const;

/** One bill: what the domain engines found, in order of money. Hidden when no engine applies. */
export function InvoiceForensics({ inv }: { inv: Invoice }) {
  const { state } = useAudited();
  const [prefs] = useDomainPrefs();
  const vendor = state.vendors.find((v) => v.id === inv.vendorId);
  const domains = useMemo(() => domainsOf(inv, vendor), [inv, vendor]);
  const found = useMemo(() => domainAudit(state, inv, prefs), [state, inv, prefs]);
  if (!domains.length) return null;
  const short = regimeById(prefs.shortWindow), long = regimeById(prefs.longWindow), day = today();
  const risk = found.reduce((a, f) => a + f.atRiskCents, 0);
  return (
    <section aria-label="Domain checks" className="mb-4" data-testid="domain-forensics">
      <Card className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Microscope className="size-4 text-muted-foreground" aria-hidden />{domains.map((d) => DOMAIN_LABEL[d]).join(" · ")} checks</h2>
          <span className="flex flex-wrap gap-1.5"><ClockBadge clock={disputeClock(inv.date, short, day)} label={short.days ? `${short.days}-day` : short.label} /><ClockBadge clock={disputeClock(inv.date, long, day)} label={long.years ? `${long.years}-year` : long.label} /></span>
        </div>
        {found.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Meter, tariff, code and fee checks found nothing on this bill. That is not a guarantee: they only use figures printed on it{domains.includes("medical") ? " and the insurer statement lines you typed" : ""}.</p> : (
          <>
            <p className="mt-2 text-xs text-muted-foreground">{found.length} question{found.length === 1 ? "" : "s"}{risk > 0 ? <> · up to <span className="num font-semibold">{money(risk, inv.currency)}</span> in dispute</> : null}. Some overlap the main findings above, so this is not added to them.</p>
            <ul className="mt-3 divide-y divide-line">
              {[...found].sort((a, b) => b.atRiskCents - a.atRiskCents).map((f) => <FindingRow key={f.id} f={f} cur={inv.currency} />)}
            </ul>
          </>
        )}
        {domains.includes("telecom") && <TelecomSetup key={inv.vendorId} vendorId={inv.vendorId} />}
      </Card>
    </section>
  );
}

function FindingRow({ f, cur }: { f: DomainFinding; cur: string }) {
  return (
    <li className="py-3">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm font-medium">{f.title}</p>
        {f.atRiskCents > 0 && <span className={cn("num shrink-0 text-sm font-semibold", f.severity === "high" && "text-bad")}>{money(f.atRiskCents, cur)}</span>}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">{f.detail}</p>
      <p className="num mt-1 text-xs text-muted-foreground">Expected {f.expected} · billed {f.actual}</p>
    </li>
  );
}
