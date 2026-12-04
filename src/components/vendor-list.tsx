"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowRight, CircleAlert, Search, Store, Upload, X } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import { useVendorStats } from "@/lib/data/hooks";
import { fmtDate } from "@/lib/format";
import { buildInsights, recoveryTotals, type VendorInsight } from "@/lib/vendors/insights";
import { cn } from "@/lib/cn";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { AttentionPill, ChangeFigure, Reveal, Spark, ToneBadge } from "@/components/vendor-parts";

const SORTS = { attention: "Needs attention", name: "Name", change: "Change vs typical", recent: "Last invoice" } as const;
type SortKey = keyof typeof SORTS;
const FILTERS = { review: "Needs review", increase: "Price increase", recovery: "Open recovery" } as const;
type FilterKey = keyof typeof FILTERS;

const matches = (i: VendorInsight, f: FilterKey | "all") =>
  f === "all" || (f === "review" && i.openFindings.length > 0) || (f === "increase" && i.pctVsTypical !== null && i.pctVsTypical >= i.limit) || (f === "recovery" && i.openRecovery.length > 0);

const MotionRow = motion.create(TableRow);

export function VendorList() {
  const router = useRouter();
  const reduce = useReducedMotion();
  const { state, audits, stats } = useVendorStats();
  const sp = useSearchParams();
  const q = sp.get("q") ?? "", category = sp.get("category") ?? "all";
  const filter = (sp.get("filter") ?? "all") as FilterKey | "all";
  const sort = (sp.get("sort") ?? "attention") as SortKey;
  const set = (patch: Record<string, string>) => {
    const n = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(patch)) { if (v && v !== "all" && !(k === "sort" && v === "attention")) n.set(k, v); else n.delete(k); }
    window.history.replaceState(null, "", `/vendors${n.toString() ? `?${n}` : ""}`);
  };
  const categories = useMemo(() => [...new Set(state.vendors.map((v) => v.category))].sort(), [state.vendors]);
  const insights = useMemo(() => buildInsights(state, audits, stats), [state, audits, stats]);
  const filtered = q.trim() !== "" || category !== "all" || filter !== "all";
  const clear = () => set({ q: "", category: "all", filter: "all" });

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const sev = (i: VendorInsight) => (i.topFinding?.classification === "LIKELY_ERROR" ? 2 : i.openFindings.length ? 1 : 0);
    return insights
      .filter((i) => (!needle || i.stat.vendor.name.toLowerCase().includes(needle)) && (category === "all" || i.stat.vendor.category === category) && matches(i, filter))
      .sort((a, b) =>
        sort === "change" ? (b.pctVsTypical ?? -999) - (a.pctVsTypical ?? -999)
        : sort === "recent" ? (b.stat.lastInvoiceDate ?? "").localeCompare(a.stat.lastInvoiceDate ?? "")
        : sort === "name" ? a.stat.vendor.name.localeCompare(b.stat.vendor.name)
        : sev(b) - sev(a) || (b.pctVsTypical ?? -999) - (a.pctVsTypical ?? -999) || a.stat.vendor.name.localeCompare(b.stat.vendor.name));
  }, [insights, q, category, filter, sort]);

  const next = useMemo(() => {
    const rank = (i: VendorInsight) => (i.topFinding!.classification === "LIKELY_ERROR" ? 1 : 0);
    return insights.filter((i) => i.topFinding && i.stat.vendor.monitoring.enabled).sort((a, b) => rank(b) - rank(a) || D(b.topFinding!.amountAtRisk).comparedTo(D(a.topFinding!.amountAtRisk)))[0];
  }, [insights]);
  const isDemo = state.invoices.length > 0 && state.invoices.every((i) => i.source === "demo");

  return (
    <TooltipProvider>
      <Reveal>
        <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Vendors</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Which vendors are getting more expensive, what you usually pay, and what to look at next.</p>
          </div>
          {isDemo && <ToneBadge tone="primary">Demo data</ToneBadge>}
        </header>
      </Reveal>

      {next?.topFinding && (
        <Reveal delay={0.05} className="mb-4">
          <Alert className="border-warn-line bg-warn-bg text-warn">
            <CircleAlert aria-hidden />
            <AlertTitle>Review next · {next.stat.vendor.name}</AlertTitle>
            <AlertDescription className="text-foreground">
              {next.topFinding.title}{" "}
              <Link href={`/invoices/${next.topFinding.invoiceId}?finding=${encodeURIComponent(next.topFinding.id)}`} className="inline-flex items-center gap-1 font-medium text-warn underline-offset-4 hover:underline">Open invoice<ArrowRight className="size-3.5" aria-hidden /></Link>
            </AlertDescription>
          </Alert>
        </Reveal>
      )}

      <Reveal delay={0.1}>
        <Card className="gap-0 py-0">
          <div className="space-y-3 border-b p-4">
            <div className="flex flex-wrap gap-3">
              <div className="relative min-w-52 flex-1">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" aria-hidden />
                <Input type="search" aria-label="Search vendors" placeholder="Search vendors" value={q} onChange={(e) => set({ q: e.target.value })} className="pl-8" />
              </div>
              <Select value={category} onValueChange={(v) => set({ category: v ?? "all" })}>
                <SelectTrigger aria-label="Filter by category" className="w-full sm:w-48"><SelectValue>{category === "all" ? "All categories" : category}</SelectValue></SelectTrigger>
                <SelectContent><SelectItem value="all">All categories</SelectItem>{categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={sort} onValueChange={(v) => set({ sort: v ?? "attention" })}>
                <SelectTrigger aria-label="Sort vendors" className="w-full sm:w-56"><SelectValue>Sort: {SORTS[sort] ?? SORTS.attention}</SelectValue></SelectTrigger>
                <SelectContent>{Object.entries(SORTS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div role="group" aria-label="Quick filters" className="flex flex-wrap items-center gap-2">
              {(Object.keys(FILTERS) as FilterKey[]).map((k) => (
                <Button key={k} size="sm" variant={filter === k ? "default" : "outline"} aria-pressed={filter === k} onClick={() => set({ filter: filter === k ? "all" : k })}>
                  {FILTERS[k]} <span className="num opacity-80">({insights.filter((i) => matches(i, k)).length})</span>
                </Button>
              ))}
              <AnimatePresence>
                {filtered && (
                  <motion.span initial={reduce ? false : { opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -6 }}>
                    <Button size="sm" variant="ghost" onClick={clear}><X aria-hidden />Clear</Button>
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
          </div>

          {state.vendors.length === 0 ? (
            <Empty>
              <EmptyHeader><EmptyMedia variant="icon"><Store /></EmptyMedia><EmptyTitle>No vendors yet</EmptyTitle><EmptyDescription>Vendors appear automatically from the invoices you upload. After two or three invoices from the same vendor we can tell you what a usual charge looks like.</EmptyDescription></EmptyHeader>
              <EmptyContent><Button nativeButton={false} render={<Link href="/invoices/new" />}><Upload aria-hidden />Upload an invoice</Button></EmptyContent>
            </Empty>
          ) : rows.length === 0 ? (
            <Empty>
              <EmptyHeader><EmptyMedia variant="icon"><Search /></EmptyMedia><EmptyTitle>No vendors match</EmptyTitle><EmptyDescription>{q.trim() ? <>Nothing matches “{q.trim()}”{filter !== "all" || category !== "all" ? " with the current filters" : ""}.</> : "No vendor fits the current filters."}</EmptyDescription></EmptyHeader>
              <EmptyContent><Button variant="outline" size="sm" onClick={clear}>Clear search and filters</Button></EmptyContent>
            </Empty>
          ) : (
            <Table>
              <caption className="sr-only">Vendors, with latest invoice, typical spend and change versus typical</caption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-5">Vendor</TableHead>
                  <TableHead className="text-right">Latest invoice</TableHead>
                  <TableHead className="hidden text-right md:table-cell"><HeadHint label="Typical" hint="Average total of every earlier invoice from this vendor." /></TableHead>
                  <TableHead className="text-right"><HeadHint label="Change vs typical" hint="(Latest − typical) ÷ typical, on invoice totals including fees and tax." /></TableHead>
                  <TableHead className="hidden lg:table-cell">Open</TableHead>
                  <TableHead className="hidden md:table-cell">Next due</TableHead>
                  <TableHead className="hidden pr-5 lg:table-cell">Trend</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <AnimatePresence initial>
                  {rows.map((i, n) => (
                    <MotionRow key={i.stat.vendor.id} layout={!reduce} initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25, delay: Math.min(n, 8) * 0.04 }}
                      onClick={(e) => { if (!(e.target as HTMLElement).closest("a,button")) router.push(`/vendors/${i.stat.vendor.id}`); }} className="cursor-pointer align-top">
                      <VendorCells i={i} />
                    </MotionRow>
                  ))}
                </AnimatePresence>
              </TableBody>
            </Table>
          )}
          {state.vendors.length > 0 && (
            <p className="border-t px-5 py-3 text-xs text-muted-foreground">
              <strong className="font-medium text-foreground">Typical</strong> is the average total of every earlier invoice from the vendor, in the latest invoice&apos;s currency. <strong className="font-medium text-foreground">Change</strong> is the latest total against it, fees and tax included. Usage-based vendors only count as an increase above 15%. Trend shows up to the last 8 invoice totals.
            </p>
          )}
        </Card>
      </Reveal>
    </TooltipProvider>
  );
}

function HeadHint({ label, hint }: { label: string; hint: string }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="cursor-help underline decoration-dotted underline-offset-4" />}>{label}</TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}

function VendorCells({ i }: { i: VendorInsight }) {
  const { vendor } = i.stat;
  const cur = i.currency;
  const m = (v: string | number) => formatMoney(v, cur);
  const rec = recoveryTotals(i.openRecovery);
  const top = i.topFinding;
  const trend = i.pctVsTypical === null || Math.abs(i.pctVsTypical) < 2 ? "flat" : i.pctVsTypical > 0 ? "up" : "down";
  const lead = [...i.components].sort((a, b) => b.amount.abs().comparedTo(a.amount.abs()))[0];
  return (
    <>
      <TableCell className="py-3 pl-5 whitespace-normal">
        <Link href={`/vendors/${vendor.id}`} className="font-medium hover:underline">{vendor.name}</Link>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{vendor.category}{vendor.billing === "variable" ? " · usage-based" : ""}</span>
          <AttentionPill value={i.attention} />
        </div>
        <p className="mt-1 text-xs text-muted-foreground md:hidden">
          {i.typical ? <>Typical <span className="num">{m(i.typical.toFixed(2))}</span></> : "No baseline yet"}
          {i.nextDue && <> · {i.nextDue.overdue ? "Overdue since" : "Due"} {fmtDate(i.nextDue.invoice.dueDate)}</>}
        </p>
      </TableCell>
      <TableCell className="num py-3 text-right">
        {i.latest ? <>{m(i.latest.total)}<span className="block text-xs text-muted-foreground">{fmtDate(i.latest.date)}</span></> : "—"}
        {i.otherCurrencies.length > 0 && <span className="mt-0.5 block text-xs text-muted-foreground">+ {i.otherCurrencies.join(", ")} invoices, not compared</span>}
      </TableCell>
      <TableCell className="num hidden py-3 text-right md:table-cell">
        {i.typical ? <>{m(i.typical.toFixed(2))}<span className="block text-xs text-muted-foreground">avg of {i.priorCount}</span></> : <span className="text-muted-foreground">—</span>}
      </TableCell>
      <TableCell className="py-3 text-right whitespace-normal">
        <ChangeFigure pct={i.pctVsTypical} limit={i.limit} />
        {lead && Math.abs(i.pctVsTypical ?? 0) >= 1 && <span className="mt-0.5 block text-xs text-muted-foreground">mostly {lead.label.toLowerCase()}</span>}
      </TableCell>
      <TableCell className="hidden py-3 whitespace-normal lg:table-cell">
        {top ? <Link href={`/invoices/${top.invoiceId}?finding=${encodeURIComponent(top.id)}`} className="font-medium text-warn hover:underline" title={top.title}>{i.openFindings.length} finding{i.openFindings.length === 1 ? "" : "s"}</Link> : <span className="text-muted-foreground">None</span>}
        {rec.length > 0 && <Link href="/recovery" className="mt-0.5 block text-xs text-muted-foreground hover:underline">Recovery {rec.map((r) => formatMoney(r.amount, r.currency)).join(" + ")}</Link>}
      </TableCell>
      <TableCell className="hidden py-3 whitespace-normal md:table-cell">
        {i.nextDue ? <><span className={cn(i.nextDue.overdue && "font-medium text-bad")}>{fmtDate(i.nextDue.invoice.dueDate)}</span><span className="block text-xs text-muted-foreground">{i.nextDue.overdue ? "Overdue" : "Unpaid"} · {i.nextDue.invoice.number}</span></> : <span className="text-muted-foreground">All paid</span>}
      </TableCell>
      <TableCell className="hidden py-3 pr-5 lg:table-cell"><Spark values={i.series.map((x) => Number(x.total))} currency={cur} tone={trend} /></TableCell>
    </>
  );
}
