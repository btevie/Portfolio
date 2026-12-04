"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowRight, Plus, Store, Trash2 } from "lucide-react";
import { D, formatMoney, isValidDecimal } from "@/lib/audit/money";
import { useVendorStats } from "@/lib/data/hooks";
import { detectRecurring, isOpen } from "@/lib/data/selectors";
import { actions } from "@/lib/data/store";
import { fmtDate, STATUS_LABEL } from "@/lib/format";
import type { AuditFinding, VendorCategory } from "@/lib/types";
import { buildInsights, fmtPct, recoveryTotals, type VendorInsight } from "@/lib/vendors/insights";
import { cn } from "@/lib/cn";
import { ClassBadge } from "@/components/ui";
import { LineChart } from "@/components/charts";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AttentionPill, ChangeFigure, Reveal, ToneBadge, type Tone } from "@/components/vendor-parts";

const CATEGORIES: VendorCategory[] = ["Infrastructure", "Cloud usage", "Telecom", "Workspace", "Software", "Professional services", "Other"];
const RECOVERY_TONE: Record<string, Tone> = { flagged: "warn", disputed: "primary", vendor_responded: "primary", credit_issued: "ok", recovered: "ok", dismissed: "neutral" };
const CLOSED = ["recovered", "credit_issued", "dismissed"];

export function VendorDetail({ id }: { id: string }) {
  const { state, audits, stats } = useVendorStats();
  const insight = useMemo(() => buildInsights(state, audits, stats).find((x) => x.stat.vendor.id === id), [state, audits, stats, id]);
  const [expected, setExpected] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [rate, setRate] = useState({ match: "", unitPrice: "", unit: "hour" });
  const [rateErr, setRateErr] = useState("");
  const recurring = useMemo(() => (insight ? detectRecurring(insight.series) : null), [insight]);

  if (!insight) return (
    <Card><Empty>
      <EmptyHeader><EmptyMedia variant="icon"><Store /></EmptyMedia><EmptyTitle>Vendor not found</EmptyTitle><EmptyDescription>It may have been removed when demo data was reset.</EmptyDescription></EmptyHeader>
      <EmptyContent><Button nativeButton={false} render={<Link href="/vendors" />}>Back to vendors</Button></EmptyContent>
    </Empty></Card>
  );
  const s = insight.stat;
  const { vendor } = s;
  const cur = insight.currency;
  const m = (v: string | number) => formatMoney(v, cur);
  const rates = state.contractRates.filter((r) => r.vendorId === vendor.id);
  const expectedValue = expected ?? vendor.expectedAmount ?? "";
  const isDemo = s.invoices.length > 0 && s.invoices.every((i) => i.source === "demo");
  const series = insight.series;
  const shown = series.slice(-12);
  const points = shown.map((i) => ({ label: new Date(i.date + "T00:00:00Z").toLocaleString("en", { month: "short", timeZone: "UTC" }), value: Number(i.total), flagged: (audits[i.id]?.findings.filter((f) => isOpen(state, f)).length ?? 0) > 0 }));
  const invById = new Map(s.invoices.map((i) => [i.id, i]));
  const stateOf = (f: AuditFinding) => {
    const rec = state.recovery.find((r) => r.findingId === f.id);
    if (state.decisions[f.id] === "dismissed") return { label: "Dismissed by you", tone: "neutral" as Tone, open: false, rec };
    if (rec && !isOpen(state, f)) return { label: `Recovery: ${STATUS_LABEL[rec.status]}`, tone: RECOVERY_TONE[rec.status], open: false, rec };
    return { label: rec ? `In recovery: ${STATUS_LABEL[rec.status]}` : "Open", tone: "warn" as Tone, open: true, rec };
  };
  const findings = s.invoices.flatMap((i) => audits[i.id]?.findings ?? []).map((f) => ({ f, st: stateOf(f), inv: invById.get(f.invoiceId)! }))
    .sort((a, b) => Number(b.st.open) - Number(a.st.open) || b.inv.date.localeCompare(a.inv.date));
  const recoveries = state.recovery.filter((r) => r.vendorId === vendor.id).sort((a, b) => Number(CLOSED.includes(a.status)) - Number(CLOSED.includes(b.status)) || b.updatedAt.localeCompare(a.updatedAt));
  const openRec = recoveryTotals(insight.openRecovery);

  function saveExpected() {
    const v = expectedValue.trim();
    if (v && (!isValidDecimal(v) || D(v).lte(0))) { setSaved("Enter a positive amount, e.g. 120.00"); return; }
    actions.updateVendor(vendor.id, { expectedAmount: v ? D(v).toFixed(2) : undefined });
    setExpected(null); setSaved(v ? "Expected amount saved." : "Expected amount cleared.");
  }

  function addRate(e: React.FormEvent) {
    e.preventDefault();
    if (!rate.match.trim() || !isValidDecimal(rate.unitPrice) || D(rate.unitPrice).lte(0)) { setRateErr("Enter a keyword from the line description and a positive unit price."); return; }
    actions.addContractRate({ vendorId: vendor.id, match: rate.match.trim(), unitPrice: D(rate.unitPrice).toFixed(2), unit: rate.unit.trim() || "unit", currency: cur });
    setRate({ match: "", unitPrice: "", unit: "hour" }); setRateErr("");
  }

  return (
    <>
      <p className="mb-3 text-sm"><Link href="/vendors" className="text-muted-foreground hover:text-foreground hover:underline">← Vendors</Link></p>
      <Reveal>
        <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{vendor.name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{vendor.category} · {vendor.billing === "variable" ? "Usage-based billing — wider tolerances apply" : "Fixed recurring billing"}</p>
          </div>
          <div className="flex items-center gap-2">{isDemo && <ToneBadge tone="primary">Demo data</ToneBadge>}<AttentionPill value={insight.attention} /></div>
        </header>
      </Reveal>

      <Reveal delay={0.05}>
        <Card className="mb-6 gap-0 py-0">
          <section aria-label="Vendor summary" className="grid grid-cols-2 lg:grid-cols-4 lg:divide-x">
            <Fact label="Latest invoice" value={insight.latest ? m(insight.latest.total) : "—"} sub={insight.latest ? `${insight.latest.number} · ${fmtDate(insight.latest.date)}` : "No invoices"} href={insight.latest ? `/invoices/${insight.latest.id}` : undefined} />
            <Fact label="Typical invoice" value={insight.typical ? m(insight.typical.toFixed(2)) : "—"} sub={insight.typical ? `Average of ${insight.priorCount} earlier invoice${insight.priorCount === 1 ? "" : "s"}` : "Needs one earlier invoice"} />
            <Fact label="Latest vs typical" value={<ChangeFigure pct={insight.pctVsTypical} limit={insight.limit} />} sub={insight.pctVsPrevious !== null ? `${fmtPct(insight.pctVsPrevious)} vs previous invoice` : "No previous invoice"} />
            <Fact label="Next due" value={insight.nextDue ? fmtDate(insight.nextDue.invoice.dueDate) : "All paid"} tone={insight.nextDue?.overdue ? "bad" : undefined} sub={insight.nextDue ? `${insight.nextDue.overdue ? "Overdue" : "Unpaid"} · ${m(insight.nextDue.invoice.total)}` : "No unpaid invoices"} href={insight.nextDue ? `/invoices/${insight.nextDue.invoice.id}` : undefined} />
          </section>
        </Card>
      </Reveal>
      {insight.otherCurrencies.length > 0 && <p role="note" className="-mt-3 mb-6 text-xs text-muted-foreground">This vendor also billed in {insight.otherCurrencies.join(", ")}. Those invoices are listed below but not compared with {cur} ones.</p>}

      <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div className="min-w-0 space-y-6">
          <Reveal delay={0.1}><WhyChanged insight={insight} fmt={m} /></Reveal>

          <Reveal delay={0.15}>
            <Card>
              <CardHeader className="border-b"><CardTitle>Spend per invoice</CardTitle>
                {shown.length > 0 && <CardDescription>{cur} · {fmtDate(shown[0].date)} – {fmtDate(shown[shown.length - 1].date)} · {shown.length} invoice{shown.length === 1 ? "" : "s"}. Dashed line is typical (average of earlier invoices). Amber points have open findings.</CardDescription>}
              </CardHeader>
              <CardContent>
                {series.length < 2 ? (
                  <Empty><EmptyHeader><EmptyMedia variant="icon"><Store /></EmptyMedia><EmptyTitle>Not enough history</EmptyTitle><EmptyDescription>We need at least two {cur} invoices from this vendor to show a trend and work out what is usual. Upload more invoices to improve monitoring.</EmptyDescription></EmptyHeader></Empty>
                ) : <LineChart points={points} average={insight.typical ? insight.typical.toNumber() : null} currency={cur} ariaLabel={`${vendor.name} invoice totals in ${cur}: ${points.map((p) => `${p.label} ${p.value}`).join(", ")}`} />}
              </CardContent>
            </Card>
          </Reveal>

          <Reveal delay={0.2}>
            <Card>
              <CardHeader className="border-b"><CardTitle>Anomalies</CardTitle><CardDescription>Detected by our checks. An anomaly is not a confirmed error until you confirm it on the invoice.</CardDescription></CardHeader>
              {findings.length === 0 ? <CardContent><p className="text-sm text-muted-foreground">No anomalies detected on {s.invoiceCount} invoice{s.invoiceCount === 1 ? "" : "s"}. We&apos;ll keep watching for changes.</p></CardContent> : (
                <ul className="divide-y">{findings.map(({ f, st, inv }) => (
                  <li key={f.id} className="px-4 py-3.5">
                    <div className="flex flex-wrap items-center gap-2"><ToneBadge tone={st.tone}>{st.label}</ToneBadge><span className="text-xs text-muted-foreground">{inv.number} · {fmtDate(inv.date)}</span></div>
                    <p className="mt-1.5 text-sm font-medium">{f.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground"><span className="num">{f.actual}</span> billed vs expected <span className="num">{f.expected}</span>{D(f.amountAtRisk).gt(0) && <> · up to <span className="num">{formatMoney(f.amountAtRisk, inv.currency)}</span> at stake</>}</p>
                    {st.open && <p className="mt-1.5 text-xs"><span className="font-medium">Next step:</span> {f.recommendedAction}</p>}
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      <Button size="sm" variant={st.open ? "default" : "outline"} nativeButton={false} render={<Link href={`/invoices/${f.invoiceId}?finding=${encodeURIComponent(f.id)}`} />}>{st.open ? "Review on invoice" : "View invoice"}<ArrowRight aria-hidden /></Button>
                      {st.rec ? <Button size="sm" variant="outline" nativeButton={false} render={<Link href="/recovery" />}>View recovery case</Button>
                        : st.open && D(f.amountAtRisk).gt(0) && <Button size="sm" variant="outline" onClick={() => actions.addRecovery({ vendorId: vendor.id, vendorName: vendor.name, invoiceId: inv.id, findingId: f.id, title: f.title, amount: f.amountAtRisk, currency: inv.currency, notes: "" })}>Track in Recovery</Button>}
                    </div>
                  </li>
                ))}</ul>
              )}
            </Card>
          </Reveal>

          <Reveal delay={0.25}>
            <Card className="gap-0 pb-0">
              <CardHeader className="border-b"><CardTitle>Invoice history</CardTitle><CardDescription>{s.invoiceCount} invoice{s.invoiceCount === 1 ? "" : "s"}, newest first. Re-sent copies are listed but counted once in typical spend.</CardDescription></CardHeader>
              <Table>
                <TableHeader><TableRow><TableHead className="pl-4">Invoice</TableHead><TableHead>Date</TableHead><TableHead>Due</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="pr-4">Result</TableHead></TableRow></TableHeader>
                <TableBody>{s.invoices.map((i) => {
                  const a = audits[i.id];
                  const open = a ? a.findings.filter((f) => isOpen(state, f)) : [];
                  return (
                    <TableRow key={i.id}>
                      <TableCell className="pl-4 font-medium"><Link href={`/invoices/${i.id}`} className="hover:underline">{i.number}</Link></TableCell>
                      <TableCell className="text-muted-foreground">{fmtDate(i.date)}</TableCell>
                      <TableCell className="text-muted-foreground">{i.paymentStatus === "paid" ? "Paid" : <span className={cn(i.paymentStatus === "overdue" && "font-medium text-bad")}>{fmtDate(i.dueDate)}</span>}</TableCell>
                      <TableCell className="num text-right">{formatMoney(i.total, i.currency)}</TableCell>
                      <TableCell className="pr-4"><ClassBadge value={open.length ? (open.some((f) => f.classification === "LIKELY_ERROR") ? "LIKELY_ERROR" : "REVIEW_NEEDED") : "CLEAR"} size="sm" /></TableCell>
                    </TableRow>
                  );
                })}</TableBody>
              </Table>
            </Card>
          </Reveal>
        </div>

        <div className="min-w-0 space-y-6">
          <Reveal delay={0.1}>
            <Card>
              <CardHeader className="border-b"><CardTitle>Recovery</CardTitle><CardDescription>{openRec.length ? `Open: ${openRec.map((r) => formatMoney(r.amount, r.currency)).join(" + ")}` : "No open cases for this vendor."}</CardDescription><CardAction><Link href="/recovery" className="text-xs font-medium text-primary hover:underline">Recovery tracker</Link></CardAction></CardHeader>
              {recoveries.length === 0 ? <CardContent><p className="text-sm text-muted-foreground">Nothing tracked yet. When a finding has money at stake you can track it from the anomaly list.</p></CardContent> : (
                <ul className="divide-y">{recoveries.map((r) => (
                  <li key={r.id} className="px-4 py-3"><div className="flex items-start justify-between gap-3"><p className="text-sm font-medium">{r.title}</p><span className="num shrink-0 text-sm">{formatMoney(r.amount, r.currency)}</span></div>
                    <div className="mt-1 flex flex-wrap items-center gap-2"><ToneBadge tone={RECOVERY_TONE[r.status]}>{STATUS_LABEL[r.status]}</ToneBadge><span className="text-xs text-muted-foreground">Updated {fmtDate(r.updatedAt)}</span>{r.invoiceId && invById.has(r.invoiceId) && <Link href={`/invoices/${r.invoiceId}`} className="text-xs text-primary hover:underline">Invoice {invById.get(r.invoiceId)!.number}</Link>}</div>
                  </li>
                ))}</ul>
              )}
            </Card>
          </Reveal>

          <Reveal delay={0.15}>
            <Card>
              <CardHeader className="border-b"><CardTitle>Recurring charges</CardTitle></CardHeader>
              <CardContent className="text-sm">
                {recurring ? <p>Looks like a <strong>monthly</strong> charge of <strong className="num">{m(recurring.monthly.toFixed(2))}</strong>. Next invoice expected around <strong>{fmtDate(recurring.nextExpected)}</strong>.</p>
                  : <p className="text-muted-foreground">No regular monthly pattern detected{vendor.billing === "variable" ? " — expected for usage-based billing" : ""}.</p>}
              </CardContent>
            </Card>
          </Reveal>

          <Reveal delay={0.2}>
            <Card>
              <CardHeader className="border-b"><CardTitle>What you expect to pay</CardTitle><CardDescription>Optional. Used to flag totals that differ by more than 1%.</CardDescription></CardHeader>
              <CardContent className="space-y-2">
                <Label htmlFor="expected">Expected invoice total ({cur})</Label>
                <div className="flex gap-2"><Input id="expected" inputMode="decimal" value={expectedValue} onChange={(e) => { setExpected(e.target.value); setSaved(""); }} placeholder="e.g. 145.20" /><Button variant="outline" onClick={saveExpected}>Save</Button></div>
                <p className="text-xs text-muted-foreground">{vendor.expectedAmount ? `Currently ${m(vendor.expectedAmount)}` : "Not set"}</p>
                <p role="status" className="min-h-4 text-xs text-muted-foreground">{saved}</p>
              </CardContent>
            </Card>
          </Reveal>

          <Reveal delay={0.25}>
            <Card>
              <CardHeader className="border-b"><CardTitle>Agreed contract rates</CardTitle><CardDescription>Rates you entered. Lines billed above one are flagged for review.</CardDescription></CardHeader>
              {rates.length > 0 && <ul className="divide-y">{rates.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm"><span>“{r.match}” — <strong className="num">{formatMoney(r.unitPrice, r.currency)}</strong> / {r.unit}{r.note && <span className="block text-xs text-muted-foreground">{r.note}</span>}</span>
                  <Button size="icon-sm" variant="ghost" aria-label={`Remove rate ${r.match}`} onClick={() => actions.removeContractRate(r.id)}><Trash2 aria-hidden /></Button></li>
              ))}</ul>}
              <CardContent>
                {rates.length === 0 && <p className="mb-3 text-sm text-muted-foreground">No agreed rates recorded for this vendor.</p>}
                <form onSubmit={addRate} className="grid grid-cols-[1fr_90px_80px] gap-2">
                  <Input aria-label="Line description keyword" placeholder="Keyword (e.g. consulting)" value={rate.match} onChange={(e) => setRate({ ...rate, match: e.target.value })} />
                  <Input aria-label="Agreed unit price" inputMode="decimal" placeholder="Rate" value={rate.unitPrice} onChange={(e) => setRate({ ...rate, unitPrice: e.target.value })} />
                  <Input aria-label="Unit" placeholder="Unit" value={rate.unit} onChange={(e) => setRate({ ...rate, unit: e.target.value })} />
                  <Button type="submit" variant="outline" size="sm" className="col-span-3 justify-self-start"><Plus aria-hidden />Add rate</Button>
                  {rateErr && <p role="alert" className="col-span-3 text-xs text-bad">{rateErr}</p>}
                </form>
              </CardContent>
            </Card>
          </Reveal>

          <Reveal delay={0.3}>
            <Card>
              <CardHeader className="border-b"><CardTitle>Monitoring</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <SwitchRow id="mon-enabled" label="Monitor this vendor" description="Include in alerts and price-change tracking." checked={vendor.monitoring.enabled} onChange={(v) => actions.updateVendor(vendor.id, { monitoring: { ...vendor.monitoring, enabled: v } })} />
                <Separator />
                <SwitchRow id="mon-notify" label="Notify me of anomalies" checked={vendor.monitoring.notify} onChange={(v) => actions.updateVendor(vendor.id, { monitoring: { ...vendor.monitoring, notify: v } })} />
                <Separator />
                <SwitchRow id="mon-variable" label="Usage-based billing" description="Charges legitimately vary; thresholds are widened 3×." checked={vendor.billing === "variable"} onChange={(v) => actions.updateVendor(vendor.id, { billing: v ? "variable" : "fixed" })} />
                <Separator />
                <div className="space-y-2">
                  <Label htmlFor="mon-cat">Category</Label>
                  <Select value={vendor.category} onValueChange={(v) => v && actions.updateVendor(vendor.id, { category: v as VendorCategory })}>
                    <SelectTrigger id="mon-cat" className="w-full"><SelectValue>{vendor.category}</SelectValue></SelectTrigger>
                    <SelectContent>{CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </CardContent>
            </Card>
          </Reveal>
        </div>
      </div>
    </>
  );
}

function SwitchRow({ id, label, description, checked, onChange }: { id: string; label: string; description?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div><Label htmlFor={id}>{label}</Label>{description && <p className="text-xs text-muted-foreground">{description}</p>}</div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function Fact({ label, value, sub, href, tone }: { label: string; value: React.ReactNode; sub: string; href?: string; tone?: "bad" }) {
  const body = (
    <div className="px-4 py-3.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={cn("num mt-1 text-lg font-semibold", tone === "bad" && "text-bad")}>{value}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>
    </div>
  );
  return href ? <Link href={href} className="block hover:bg-secondary">{body}</Link> : body;
}

function WhyChanged({ insight, fmt }: { insight: VendorInsight; fmt: (v: string | number) => string }) {
  const { verdict, components, latest, typical } = insight;
  const top = insight.topFinding;
  return (
    <Card>
      <CardHeader className="border-b"><CardTitle>Why the latest invoice differs</CardTitle>{latest && typical && <CardDescription>{latest.number} ({fmt(latest.total)}) compared with typical {fmt(typical.toFixed(2))}, split by cause. Based on invoice lines only.</CardDescription>}</CardHeader>
      <CardContent>
        {!verdict || !latest ? (
          <p className="text-sm text-muted-foreground">We need at least two invoices in the same currency to compare. Until then there is nothing to explain.</p>
        ) : (
          <>
            <p className={cn("text-sm font-semibold", (insight.pctVsTypical ?? 0) > 0 ? "text-bad" : (insight.pctVsTypical ?? 0) < 0 ? "text-ok" : "text-foreground")}>{verdict.headline}</p>
            <p className="mt-1 text-sm text-muted-foreground">{verdict.body}</p>
            {components.length > 0 && (
              <Table className="mt-4">
                <caption className="sr-only">Change versus typical, by cause</caption>
                <TableHeader><TableRow><TableHead>Cause</TableHead><TableHead className="text-right">Effect (incl. tax)</TableHead></TableRow></TableHeader>
                <TableBody>
                  {components.map((c) => (
                    <TableRow key={c.kind}><TableCell className="whitespace-normal"><span className="font-medium">{c.label}</span><span className="block text-xs text-muted-foreground">{c.detail}</span></TableCell><TableCell className={cn("num text-right align-top font-medium", c.amount.gt(0) ? "text-bad" : "text-ok")}>{formatMoney(c.amount, insight.currency, { signed: true })}</TableCell></TableRow>
                  ))}
                  <TableRow className="font-semibold"><TableCell>Total difference</TableCell><TableCell className="num text-right">{formatMoney(D(latest.total).minus(typical!), insight.currency, { signed: true })}</TableCell></TableRow>
                </TableBody>
              </Table>
            )}
            <p className="mt-3 text-xs text-muted-foreground">Timing (e.g. a billing period that isn&apos;t a full month) can&apos;t be told apart from usage with the data on the invoice, and currencies are never mixed. This explains the difference; it doesn&apos;t say you were overcharged.</p>
            {top && <Button className="mt-3" size="sm" nativeButton={false} render={<Link href={`/invoices/${top.invoiceId}?finding=${encodeURIComponent(top.id)}`} />}>Review the finding on the invoice<ArrowRight aria-hidden /></Button>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
