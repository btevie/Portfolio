"use client";
import { CategoryRules, RulesBadge } from "@/components/quant/quant-controls";
import { WatchLink } from "@/components/parity/watch-link";
import { vendorCategory } from "@/lib/vendor-category";
import { SelectMenu } from "@/components/ui/select-menu";
import { setSearch, useSearch } from "@/lib/search-intent";
import { ContinueOn } from "@/components/continue-on";
import { SAMPLE_AUDIT_HREF } from "@/lib/sample-href";
import Link from "next/link";
import { DuplicateVendors } from "@/components/vendor-extras";
import { useSearchParams } from "next/navigation";
import { useDeferredValue, useMemo, useState } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, LayoutGrid, Rows3, Search, Store } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import { useVendorStats } from "@/lib/data/hooks";
import { VendorMark } from "@/components/vendor-mark";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { buttonClass, LinkButton, EmptyState, fieldClass, MotionRow, PageHeader, Pill, Delta } from "@/components/ui";
import { VendorMatrixChart } from "@/components/quant/vendor-matrix-chart";
import { Sparkline } from "@/components/charts";
import type { VendorStats } from "@/lib/data/selectors";

const SORTS = { name: "Name", change: "Price change", recent: "Last invoice", average: "Average charge" } as const;
const VENDOR_WINDOW = 48;

export const statusTone = (s: VendorStats["status"]) => (s === "Needs review" || s === "Price change" ? "warn" : s === "Stable" ? "ok" : "neutral") as "warn" | "ok" | "neutral";

const STATUSES = ["Needs review", "Price change", "Stable", "Building baseline", "Paused"] as const;

export function VendorList() {
  const { state, stats } = useVendorStats();
  const sp = useSearchParams();
  const q = useSearch("vendors"), dq = useDeferredValue(q), category = sp.get("category") ?? "all", status = sp.get("status") ?? "all", sort = (sp.get("sort") ?? "name") as keyof typeof SORTS;
  const set = (k: string, v: string) => { const n = new URLSearchParams(window.location.search); if (v && !((k === "category" || k === "status") && v === "all") && !(k === "sort" && v === "name")) n.set(k, v); else n.delete(k); window.history.replaceState(null, "", `/vendors${n.toString() ? `?${n}` : ""}`); };
  const view = sp.get("view") === "table" ? "table" : "grid";
  const setView = (v: "grid" | "table") => set("view", v === "grid" ? "" : v);
  const count = (s: string) => stats.filter((x) => x.status === s).length;
  const summary = [
    { value: "all", label: "All vendors", count: stats.length },
    ...STATUSES.map((s) => ({ value: s, label: s, count: count(s) })).filter((s) => s.count > 0 || s.value === status), // empty groups are noise
  ];
  const categories = useMemo(() => [...new Set(state.vendors.map((v) => vendorCategory(v, state.invoices)))].sort(), [state.vendors, state.invoices]);

  const rows = useMemo(() => {
    const needle = dq.trim().toLowerCase();
    return stats
      .filter((s) => (!needle || s.vendor.name.toLowerCase().includes(needle)) && (category === "all" || vendorCategory(s.vendor, state.invoices) === category) && (status === "all" || s.status === status))
      .sort((a, b) => sort === "change" ? (b.changePct ?? -999) - (a.changePct ?? -999) : sort === "recent" ? (b.lastInvoiceDate ?? "").localeCompare(a.lastInvoiceDate ?? "") : sort === "average" ? D(b.average).comparedTo(D(a.average)) : a.vendor.name.localeCompare(b.vendor.name));
  }, [stats, dq, category, status, sort, state.invoices]);

  const [limit, setLimit] = useState(VENDOR_WINDOW); // long vendor ledgers render progressively
  const shown = rows.slice(0, limit);

  return (
    <>
      <PageHeader title="Vendors" description="Each supplier and what they usually charge. Open one to see price history and anything flagged." />
      <div role="group" aria-label="Filter by vendor status" className="mb-4 flex flex-wrap gap-2">
        {summary.map((item) => {
          const active = status === item.value;
          return (
            <button key={item.value} type="button" aria-pressed={active} onClick={() => set("status", item.value)}
              className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-4 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", active ? "bg-selected text-background" : "bg-card hover:bg-accent")}>
              <span className="font-medium">{item.label}</span>
              <span className="num font-semibold">{item.count}</span>
            </button>
          );
        })}
      </div>
      {rows.length > 0 && (q.trim() || category !== "all" || status !== "all") && (
        <button type="button" onClick={() => { setSearch("vendors", ""); set("category", "all"); set("status", "all"); }} className="-mt-2 mb-3 block min-h-11 cursor-pointer text-sm font-semibold text-primary hover:underline">Reset filters</button>
      )}
      <div className="mb-4"><WatchLink /></div>
      <DuplicateVendors />
      <CategoryRules />
      <div>
        <div className="mb-3 grid grid-cols-2 gap-3 sm:flex sm:flex-wrap">
          <div className="relative col-span-2 min-w-52 flex-1">
            <Search className="pointer-events-none absolute top-3 left-3 size-4 text-subtle" aria-hidden />
            <input aria-label="Search vendors" enterKeyHint="search" placeholder="Search vendors" value={q} onChange={(e) => setSearch("vendors", e.target.value)} className={`${fieldClass} pl-9`} />
          </div>
          <SelectMenu label="Filter by category" value={category} onChange={(v) => set("category", v)} className="hidden w-48 sm:block" options={[{ value: "all", label: "All categories" }, ...categories.map((c) => ({ value: c, label: c }))]} />
          <SelectMenu label="Sort vendors" value={sort} onChange={(v) => set("sort", v)} className="hidden w-52 sm:block" options={Object.entries(SORTS).map(([k, v]) => ({ value: k, label: `Sort: ${v}` }))} />
          <div role="group" aria-label="View" className="hidden rounded-lg border bg-card p-0.5 sm:flex">{([["grid", LayoutGrid, "Cards"], ["table", Rows3, "Table"]] as const).map(([v, Icon, label]) => <button key={v} type="button" aria-pressed={view === v} aria-label={`${label} view`} onClick={() => setView(v)} className={cn("grid size-8 cursor-pointer place-items-center rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}><Icon className="size-4" aria-hidden /></button>)}</div>
        </div>
        {state.vendors.length === 0 ? (
          <EmptyState icon={Store} title="No vendors yet" action={<div className="flex flex-wrap justify-center gap-2"><LinkButton href="/invoices/new" variant="primary">Check a bill</LinkButton><LinkButton href={SAMPLE_AUDIT_HREF}>Try a sample bill</LinkButton></div>}>Vendors are added automatically when you check an invoice. Upload a bill to begin.</EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState icon={Search} title="No vendor by that name" action={<div className="flex w-full flex-col items-center gap-3"><button type="button" className={buttonClass("secondary")} onClick={() => { setSearch("vendors", ""); set("category", "all"); set("status", "all"); }}>Clear filters</button><ContinueOn bare title="Or try" steps={[
            ...(category !== "all" ? [{ id: "cat", label: "Show every category", count: state.vendors.length, onClick: () => set("category", "all") }] : []),
            ...(status !== "all" ? [{ id: "status", label: "Show every status", count: state.vendors.length, onClick: () => set("status", "all") }] : []),
            { id: "invoices", label: "Search your invoices instead", href: "/invoices" },
            { id: "upload", label: "Check a bill from a new vendor", href: "/invoices/new" },
          ].slice(0, 3)} /></div>}>Try fewer letters, or clear the filters.</EmptyState>
        ) : view === "grid" ? (
          <ul aria-label="Vendors" className="grid max-sm:divide-y max-sm:divide-border max-sm:rounded-xl max-sm:bg-card max-sm:px-4 sm:grid-cols-2 sm:gap-3 xl:grid-cols-3">{shown.map((s) => <VendorCard category={vendorCategory(s.vendor, state.invoices)} key={s.vendor.id} s={s} fallback={state.settings.currency} />)}</ul>
        ) : (
          <div className="overflow-x-auto rounded-xl bg-card">
            <table className="w-full min-w-[860px] text-sm">
              <caption className="sr-only">Vendors</caption>
              <thead className="border-b border-line-strong bg-canvas/60 text-left text-xs tracking-wider text-muted-foreground "><tr>
                {["Vendor", "Category", "Invoices", "Average", "Latest", "Change", "Last invoice", "Status", "Trend"].map((h, i) => <th key={h} scope="col" className={`px-3 py-2.5 font-medium first:pl-5 last:pr-5 ${[2, 3, 4, 5].includes(i) ? "text-right" : ""}`}>{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-line">
                {shown.map((s, i) => {
                  const cur = s.latest?.currency ?? state.settings.currency;
                  return (
                    <MotionRow key={s.vendor.id} i={i} href={`/vendors/${s.vendor.id}`} className="cursor-pointer transition-colors duration-150 hover:bg-primary-soft/50">
                      <td className="py-3 pr-3 pl-5 font-semibold"><Link href={`/vendors/${s.vendor.id}`} className="flex items-center gap-2.5 hover:underline" onClick={(e) => e.stopPropagation()}><VendorMark name={s.vendor.name} className="size-8 text-xs" />{s.vendor.name}</Link></td>
                      <td className="px-3 py-3 text-muted-foreground"><span className="flex flex-wrap items-center gap-1.5">{vendorCategory(s.vendor, state.invoices)}<RulesBadge vendor={s.vendor} /></span></td>
                      <td className="num px-3 py-3 text-right">{s.invoiceCount}</td>
                      <td className="num px-3 py-3 text-right">{s.average ? formatMoney(s.average, cur) : "—"}</td>
                      <td className="num px-3 py-3 text-right">{s.latest ? formatMoney(s.latest.total, cur) : "—"}</td>
                      <td className="num px-3 py-3 text-right">{s.changePct === null ? "—" : `${s.changePct > 0 ? "+" : ""}${s.changePct}%`}</td>
                      <td className="num px-3 py-3 text-muted-foreground">{s.lastInvoiceDate ? fmtDate(s.lastInvoiceDate) : "—"}</td>
                      <td className="px-3 py-3"><Pill tone={statusTone(s.status)}>{s.status}</Pill></td>
                      <td className="py-3 pr-5 pl-3"><span className="flex items-center gap-2"><span className="hidden sm:block"><Sparkline values={s.unique.map((i) => Number(i.total))} tone={s.trend === "up" ? "warn" : "neutral"} /></span>{s.trend === "up" ? <ArrowUpRight className="size-4 text-warn" aria-label="Trending up" /> : s.trend === "down" ? <ArrowDownRight className="size-4 text-ok" aria-label="Trending down" /> : <ArrowRight className="size-4 text-subtle" aria-label="Flat" />}</span></td>
                    </MotionRow>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > shown.length && <div className="border-t border-line p-3 text-center"><button type="button" onClick={() => setLimit((n) => n + VENDOR_WINDOW)} className="min-h-11 cursor-pointer px-4 text-sm font-medium text-primary hover:underline">Show more ({rows.length - shown.length} more)</button></div>}
      </div>
      <div className="mt-4"><VendorMatrixChart /></div>
    </>
  );
}


function VendorCard({ s, fallback, category }: { s: VendorStats; fallback: string; category: string }) {
  const cur = (s.latest?.currency ?? fallback) as "EUR" | "USD" | "GBP";
  const limit = s.vendor.billing === "variable" ? 15 : 5;
  return (
    <li className="group relative">
      <Link href={`/vendors/${s.vendor.id}`} className="flex items-center gap-3 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-muted sm:hidden">
        <VendorMark name={s.vendor.name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.9375rem] font-semibold">{s.vendor.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{category}<span className="ml-1.5 inline-block align-middle"><RulesBadge vendor={s.vendor} /></span></span>
          <span className={cn("block truncate text-xs font-medium", statusTone(s.status) === "warn" ? "text-warn" : statusTone(s.status) === "ok" ? "text-ok" : "text-muted-foreground")}>{s.status}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className="num block font-heading text-base font-semibold">{s.latest ? formatMoney(s.latest.total, cur) : "—"}</span>
          <span className="block text-xs text-muted-foreground">latest</span>
        </span>
      </Link>
      <Link href={`/vendors/${s.vendor.id}`} className="hidden h-full rounded-xl bg-card p-4 outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring sm:block">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <VendorMark name={s.vendor.name} />
            <div className="min-w-0"><p className="line-clamp-2 text-sm leading-tight font-semibold">{s.vendor.name}</p><p className="truncate text-xs text-muted-foreground">{category}</p></div>
          </div>
          <span className="flex flex-col items-end gap-1"><Pill tone={statusTone(s.status)}>{s.status}</Pill><RulesBadge vendor={s.vendor} /></span>
        </div>
        <div className="mt-3 flex items-end justify-between gap-3 sm:mt-4">
          <div><p className="eyebrow hidden !text-xs sm:block">Latest charge</p><p className="num text-xl font-semibold sm:mt-1 sm:text-2xl">{s.latest ? formatMoney(s.latest.total, cur) : "—"}</p></div>
          <span className="hidden sm:block"><Sparkline values={s.unique.map((x) => Number(x.total))} tone={s.trend === "up" ? "warn" : "neutral"} /></span>
        </div>
        <dl className="mt-4 hidden grid-cols-3 gap-2 border-t pt-3 text-xs sm:grid">
          <div><dt className="text-muted-foreground">Change</dt><dd className="mt-1"><Delta pct={s.changePct} limit={limit} /></dd></div>
          <div><dt className="text-muted-foreground">Average</dt><dd className="num mt-1 font-medium">{s.average ? formatMoney(s.average, cur) : "—"}</dd></div>
          <div><dt className="text-muted-foreground">Invoices</dt><dd className="num mt-1 font-medium">{s.invoiceCount}</dd></div>
        </dl>
        <p className="mt-2 flex items-center justify-between text-xs sm:mt-3 text-muted-foreground"><span>{s.openFindings.length > 0 ? `${s.openFindings.length} open finding${s.openFindings.length === 1 ? "" : "s"}` : s.lastInvoiceDate ? `Last invoice ${fmtDate(s.lastInvoiceDate)}` : "No invoices yet"}</span><ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-1" aria-hidden /></p>
      </Link>
    </li>
  );
}
