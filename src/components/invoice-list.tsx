"use client";
import { rememberBillsList } from "@/lib/list-return";
import { BillPatterns } from "@/components/insights-panels";
import { TriageButton } from "@/components/triage-button";
import { SelectMenu } from "@/components/ui/select-menu";
import { setSearch, useSearch } from "@/lib/search-intent";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, ArrowDownLeft, ArrowUpDown, ArrowUpRight, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, FileText, Search, SlidersHorizontal, X, HeartPulse, Smartphone } from "lucide-react";
import { D, formatMoney } from "@/lib/audit/money";
import { parseISO } from "@/lib/audit/normalize";
import { useAudited } from "@/lib/data/hooks";
import type { Audits } from "@/lib/data/selectors";
import type { AppState, Invoice } from "@/lib/types";
import { isSimulated } from "@/lib/evidence";
import { atStakeByCurrency, effectiveClassification, invoiceExposure, isOpen, paymentStatusAt, stakeSplit } from "@/lib/data/selectors";
import { fmtDate } from "@/lib/format";
import { cn } from "@/lib/cn";
import { CreditStatusPill } from "@/components/credit-tracker";
import { allCreditPositions, creditBalanceByCurrency, creditsToResolve, formatBalances } from "@/lib/credits";
import { PeriodBreakdown, QuickChips } from "@/components/bill-visuals";
import { chipCounts, matchesChips, parseChips, type ChipFacts } from "@/lib/polish";
import { vaultEnabled } from "@/lib/data/vault-session";
import { SavedViews } from "@/components/saved-views";
import { BulkBar, RowCheck, useSelection } from "@/components/bulk-bar";
import { invoicesCsv, openFindingIds, payableChanges } from "@/lib/bulk";
import { actions } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { inPeriod, overMinimum, PERIODS } from "@/lib/list-filters";
import { localISODate, normalizeAmountInput } from "@/lib/parse-guards";
import { usePrinting } from "@/lib/print";
import { categoryOptions, codingOf, hasTag, inCategory, tagOptions, tagsOf, UNCODED } from "@/lib/ap/category";
import { HiddenFindings } from "@/components/hidden-findings";
import { hiddenSummary } from "@/lib/hidden-findings";
import { DissolveGhost, GooeyPlus, useDissolveClear } from "@/components/ui/fx";
import { buttonClass, ClassBadge, EmptyState, LinkButton, MotionItem, MotionRow, Pill } from "@/components/ui";
import { categoryRef, refSalt, tagRef, vendorAddress, vendorFromAddress } from "@/lib/private-ref";

const noSubscribe = () => () => {};

const SORTS = {
  date_desc: "Newest",
  date_asc: "Oldest",
  amount_desc: "Amount",
  vendor: "Vendor",
} as const;

const FILTERS = [
  { value: "all", label: "All" },
  { value: "attention", label: "Needs checking" },
  { value: "clear", label: "Nothing flagged" },
  { value: "credits", label: "Credit notes" },
] as const;

/** The one figure that matters on this screen, centred, with what needs doing and one button. */
/** Puts a tag or category into the address as a ref, never as words. Undefined keeps what the address already says. */
function hideWords(next: URLSearchParams, tag = next.get("tag") ?? undefined, cat = next.get("cat") ?? undefined) {
  if (tag !== undefined) { if (tag) next.set("tagref", tagRef(tag)); else next.delete("tagref"); }
  if (cat !== undefined) { if (cat) next.set("catref", categoryRef(cat)); else next.delete("catref"); }
  next.delete("tag"); next.delete("cat");
}

function BillHealth({ clear, review, overdue, stake, split, others, onReview }: { clear: number; review: number; overdue: number; stake: string | null; split: string | null; others: string[]; onReview: () => void }) {
  const total = clear + review + overdue, flagged = review + overdue;
  const [, whole = "", cents = ""] = stake?.match(/^(.*?)([.,]\d{2})?$/) ?? [];
  return (
    <section aria-label="Summary" className="flex flex-col items-center rounded-xl bg-card px-4 py-3 text-center">
      <h2 className="font-sans text-sm font-normal text-muted-foreground">{stake ? "You may be overpaying" : "Nothing flagged"}</h2>
      {stake
        ? <Link href="/invoices?status=attention" aria-label={`You may be overpaying ${stake}. Show the flagged bills`} className="num font-heading text-3xl leading-tight font-semibold tracking-tight">{whole}<span className="text-muted-foreground">{cents}</span></Link>
        : <p className="num font-heading text-3xl leading-tight font-semibold">{clear}<span className="text-muted-foreground">/{total}</span></p>}
      {split && <p className="num text-xs text-muted-foreground" data-testid="stake-split">{split}</p>}
      {others.length > 0 && <p className="num text-sm text-muted-foreground">Also {others.join(", ")}</p>}
      <ul className="mt-2 grid w-full flex-1 grid-cols-3 content-center divide-x divide-border rounded-lg bg-muted/60 py-1.5">
        {([[overdue, "Overdue", "text-bad"], [review, "Needs checking", "text-warn"], [clear, "Nothing flagged", "text-ok"]] as const).map(([n, label, tone]) => (
          <li key={label} className="px-1"><span className={cn("num block font-heading text-base leading-tight font-semibold", n > 0 ? tone : "text-muted-foreground")}>{n}</span><span className="block text-xs text-muted-foreground">{label}</span></li>
        ))}
      </ul>
      <div className="flex w-full flex-wrap justify-center gap-2 pt-2">
        {flagged > 0
          ? <TriageButton className="btn-pulse h-10 flex-1 pointer-coarse:h-11" fallback={<button type="button" onClick={onReview} className="min-h-10 flex-1 cursor-pointer rounded-full bg-selected px-4 text-sm font-semibold whitespace-nowrap pointer-coarse:min-h-11 text-background outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 active:scale-[0.98]">Review {flagged} flagged {flagged === 1 ? "bill" : "bills"}</button>} />
          : <LinkButton href="/invoices/new" variant="primary" className="w-full">Check a new bill</LinkButton>}
        <p className="w-full text-xs text-muted-foreground">Our checks are not a guarantee.</p>
      </div>
    </section>
  );
}

const monthLabel = (iso: string) => { const t = parseISO(iso); return t ? new Date(t).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : "Undated"; };

const card = "rounded-xl bg-card";

const severityOrder = { high: 0, medium: 1, low: 2 } as const;

/** Themed sort menu. A native <select> pops up an OS-styled (often dark, often misplaced) list, so this renders its own. */
function SortMenu({ value, onChange }: { value: keyof typeof SORTS; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); ref.current?.querySelector("button")?.focus(); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={ref} className="relative shrink-0">
        <button type="button" aria-label="Sort invoices" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full bg-muted px-3 text-sm font-medium outline-none transition-transform focus-visible:ring-2 focus-visible:ring-ring active:scale-95">
        <ArrowUpDown className="size-4 text-muted-foreground" aria-hidden /><span className="max-sm:sr-only">{SORTS[value]}</span><ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul role="listbox" aria-label="Sort invoices" initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.97 }} transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
            className="absolute top-full right-0 z-30 mt-2 w-44 origin-top-right overflow-hidden rounded-xl bg-popover p-1.5 text-popover-foreground shadow-lg ring-1 ring-border">
            {Object.entries(SORTS).map(([key, label]) => (
              <li key={key} role="option" aria-selected={key === value}>
                <button type="button" onClick={() => { onChange(key); setOpen(false); }}
                  className={cn("flex h-11 w-full cursor-pointer items-center justify-between rounded-xl px-3 text-sm outline-none transition-colors hover:bg-muted focus-visible:bg-muted", key === value && "font-semibold")}>
                  {label}{key === value && <Check className="size-4 text-primary" aria-hidden />}
                </button>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The batch bar for ticked bills. Separate from the list so its working-out stays out of the list's memoised rows. */
function InvoiceBulkBar({ state, audits, listed, sel }: { state: AppState; audits: Audits; listed: Invoice[]; sel: ReturnType<typeof useSelection> }) {
  const flaggedToPay = (ids: string[]) => ids.filter((id) => (audits[id]?.findings ?? []).some((f) => isOpen(state, f, audits) && Number(f.amountAtRisk) > 0)).length;
  const toPaid = payableChanges(state.invoices, sel.ids, "paid"), toUnpaid = payableChanges(state.invoices, sel.ids, "unpaid");
  const findingIds = openFindingIds(state, audits, sel.ids);
  const bills = (n: number) => `${n} bill${n === 1 ? "" : "s"}`;
  const found = `${findingIds.length} open finding${findingIds.length === 1 ? "" : "s"} on ${bills(sel.ids.size)}`;
  const done = (run: (v?: string) => void) => (v?: string) => { run(v); sel.clear(); };
  const bulkActions = [
    { id: "paid", label: "Mark paid", count: toPaid.length, confirm: `${bills(toPaid.length)} will be marked paid.${flaggedToPay(toPaid) ? ` ${flaggedToPay(toPaid)} of them still ${flaggedToPay(toPaid) === 1 ? "has" : "have"} an unresolved possible overcharge.` : ""} This only records what you did.`, run: done(() => actions.bulkSetPayment(toPaid, "paid")) },
    { id: "unpaid", label: "Mark unpaid", count: toUnpaid.length, confirm: `${bills(toUnpaid.length)} will be marked unpaid.`, run: done(() => actions.bulkSetPayment(toUnpaid, "unpaid")) },
    { id: "dismiss", label: "Dismiss findings", count: findingIds.length, confirm: `${found} will be dismissed.`, run: done(() => actions.bulkDecide(findingIds, "dismissed")) },
    { id: "resolve", label: "Resolve findings", count: findingIds.length, confirm: `${found} will be marked resolved.`, run: done(() => actions.bulkDecide(findingIds, "resolved")) },
    { id: "category", label: "Set category", count: [...sel.ids].filter((id) => !state.invoices.find((i) => i.id === id)?.isCredit).length, input: { label: "Category or GL code", options: categoryOptions(state) }, confirm: "Sets this category on the ticked bills (credit notes are skipped). Anything already coded is replaced.", run: done((v) => { actions.setCodingMany([...sel.ids], v ?? ""); }) },
    { id: "tag", label: "Add tag", count: sel.ids.size, input: { label: "Tag", options: tagOptions(state) }, confirm: "Adds this tag to the ticked bills.", run: done((v) => { actions.editTags([...sel.ids], [v ?? ""]); }) },
    { id: "export", label: "Export CSV", count: sel.ids.size, run: () => downloadBlob(invoicesCsv(listed.filter((i) => sel.ids.has(i.id)), state.ap?.coding, state.ap?.tags), "overbill-invoices.csv", "text/csv") },
  ];
  return <BulkBar selected={sel.ids.size} total={listed.length} onAll={sel.all} onClear={sel.clear} actions={bulkActions} />;
}

export function InvoiceList() {
  const { state, audits } = useAudited();
  const sp = useSearchParams();
  const listQuery = sp.toString();
  useEffect(() => rememberBillsList(listQuery), [listQuery]); // "back" from a bill returns to these filters and this page
  const q = useSearch("invoices"), dq = useDeferredValue(q); // the box stays instant; the heavy filter follows a frame behind
  // in memory only: search text never goes into the address bar or history
  const status = sp.get("status") ?? "all";
  const requestedVendor = sp.get("vendor") ?? "";
  const payFilter = sp.get("pay") ?? "";
  const vendorFilter = vendorFromAddress(requestedVendor, state.vendors); // one value for the control and the filter, so a stale link cannot filter invisibly
  const requestedSort = sp.get("sort") ?? "date_desc";
  const sort = Object.prototype.hasOwnProperty.call(SORTS, requestedSort) ? (requestedSort as keyof typeof SORTS) : "date_desc";
  const requestedPeriod = sp.get("period") ?? "";
  const period = PERIODS.some((p) => p.value === requestedPeriod) ? requestedPeriod : "";
  const catOptions = useMemo(() => categoryOptions(state), [state]);
  const tagChoices = useMemo(() => tagOptions(state), [state]);
  const salt = useSyncExternalStore(noSubscribe, refSalt, () => ""); // empty while hydrating, so server and browser first agree
  const tagAsked = sp.get("tagref");
  const tagFilter = (salt && tagAsked && tagChoices.find((t) => tagRef(t) === tagAsked)) || "";
  const catAsked = sp.get("catref");
  const catFilter = (salt && catAsked && [UNCODED, ...catOptions].find((o) => categoryRef(o) === catAsked)) || ""; // a stale link cannot filter invisibly
  const minText = sp.get("min") ?? "";
  const min = normalizeAmountInput(minText);
  const minCur = `${sp.get("cur") || state.settings.currency}`;
  const printing = usePrinting();
  const pageSize = 12;
  const requestedPage = Math.max(1, Math.floor(Number(sp.get("page") ?? 1)) || 1); // a fractional page would slice from the middle of a page

  // Filters and sorting live in the URL; search text stays in memory, and tags and categories appear only as refs (URLs end up in history).
  const set = (key: string, value: string) => {
    if (key === "tag" || key === "cat") { setMany({ [key]: value }); return; }
    const next = new URLSearchParams(window.location.search);
    if (key !== "page") next.delete("page");
    if (value && !(key === "status" && value === "all") && !(key === "sort" && value === "date_desc")) next.set(key, value);
    else next.delete(key);
    window.history.replaceState(null, "", `/invoices${next.toString() ? `?${next}` : ""}`);
  };
  const setQ = (value: string) => setSearch("invoices", value);
  const dissolve = useDissolveClear(q, () => setQ(""));
  const chips = parseChips(sp.get("quick"));
  const quick = chips.join(",");
  const encrypted = useSyncExternalStore(noSubscribe, vaultEnabled, () => false);
  const setMany = (patch: Record<string, string>) => {
    const next = new URLSearchParams(window.location.search);
    next.delete("page");
    hideWords(next, patch.tag, patch.cat);
    for (const [k, v] of Object.entries(patch)) if (k !== "tag" && k !== "cat") if (v && !(k === "status" && v === "all") && !(k === "sort" && v === "date_desc")) next.set(k, v); else next.delete(k);
    window.history.replaceState(null, "", `/invoices${next.toString() ? `?${next}` : ""}`);
  };
  // ?tag=, ?cat= and a vendor id that holds the name come from links saved earlier: swap them as soon as the list opens
  const oldLink = sp.has("tag") || sp.has("cat") || (vendorFilter !== "" && vendorAddress(vendorFilter) !== requestedVendor);
  useEffect(() => {
    if (!oldLink) return;
    const next = new URLSearchParams(window.location.search);
    hideWords(next);
    if (vendorFilter) next.set("vendor", vendorAddress(vendorFilter));
    window.history.replaceState(null, "", `/invoices${next.toString() ? `?${next}` : ""}`);
  }, [oldLink, vendorFilter]);
  const clearFilters = () => { setQ(""); setMany({ status: "", vendor: "", pay: "", period: "", min: "", cur: "", quick: "", cat: "", tag: "" }); };

  const creditPos = useMemo(() => new Map(allCreditPositions(state).map((p) => [p.credit.id, p])), [state]);
  const creditsToDo = useMemo(() => creditsToResolve(state), [state]);
  const counts = useMemo(() => {
    const result = { all: state.invoices.length, attention: 0, clear: 0, overdue: 0, credits: 0 };
    for (const invoice of state.invoices) {
      if (invoice.isCredit) { result.credits += 1; continue; }
      if (isSimulated(invoice)) continue; // kept in All for inspection, but not a real bill to review or pay
      const classification = effectiveClassification(state, audits[invoice.id], audits);
      if (classification === "CLEAR") result.clear += 1;
      else {
        result.attention += 1;
        if (paymentStatusAt(invoice) === "overdue") result.overdue += 1;
      }
    }
    return result;
  }, [state, audits]);

  // Everything that depends only on the bills and their audits, worked out once and not again for every letter typed in search.
  const base = useMemo(() => state.invoices.map((invoice) => {
    const open = (audits[invoice.id]?.findings ?? []).filter((finding) => isOpen(state, finding, audits))
      .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
    return {
      invoice,
      classification: effectiveClassification(state, audits[invoice.id], audits),
      finding: open[0],
      hidden: invoice.isCredit || isSimulated(invoice) ? null : hiddenSummary(open),
      amountAtRisk: isSimulated(invoice) ? D(0) : invoiceExposure(open, invoice.total), // an invented bill has no real money at stake
      searchText: `${invoice.vendorName} ${invoice.number} ${codingOf(state, invoice)?.bucket ?? ""} ${tagsOf(state, invoice).join(" ")} ${invoice.date} ${invoice.dueDate} ${invoice.total} ${invoice.isCredit ? "credit note" : ""} ${invoice.medical ? "medical" : ""} ${open.map((finding) => finding.title).join(" ")}`.toLowerCase(),
    };
  }), [state, audits]);

  const { rows, chipTotals } = useMemo(() => {
    const asOf = localISODate();
    const extraMatch = (i: Invoice) => inPeriod(i.date, period, asOf) && overMinimum(i, normalizeAmountInput(minText), minCur);
    const needle = dq.trim().toLowerCase();
    const matched = base
      .filter(({ classification, searchText, invoice }) =>
        (!vendorFilter || invoice.vendorId === vendorFilter) &&
        inCategory(state, invoice, catFilter) && hasTag(state, invoice, tagFilter) &&
        extraMatch(invoice) &&
        (!needle || searchText.includes(needle)) &&
        (!payFilter || status === "credits" || (!invoice.isCredit && !isSimulated(invoice) && paymentStatusAt(invoice) === payFilter)) &&
        (status === "all" || (status === "credits" ? Boolean(invoice.isCredit) : !invoice.isCredit && !isSimulated(invoice) && (status === "attention" ? classification !== "CLEAR" : status === "clear" ? classification === "CLEAR" : classification === status.toUpperCase()))),
      )
      .sort((a, b) =>
        sort === "date_asc" ? (parseISO(a.invoice.date) ?? 0) - (parseISO(b.invoice.date) ?? 0)
          : sort === "amount_desc" ? a.invoice.currency.localeCompare(b.invoice.currency) || Number(b.invoice.total) - Number(a.invoice.total) /* never rank across currencies */
            : sort === "vendor" ? a.invoice.vendorName.localeCompare(b.invoice.vendorName)
              : (parseISO(b.invoice.date) ?? 0) - (parseISO(a.invoice.date) ?? 0) || b.invoice.createdAt - a.invoice.createdAt,
      );
    const active = parseChips(quick);
    const facts = (r: (typeof matched)[number]): ChipFacts => ({ invoice: r.invoice, atRisk: r.amountAtRisk, encrypted,
      overdue: !isSimulated(r.invoice) && paymentStatusAt(r.invoice) === "overdue",
      awaiting: state.recovery.some((c) => c.invoiceId === r.invoice.id && c.status === "disputed") });
    const all = matched.map(facts);
    return { rows: matched.filter((_, i) => matchesChips(all[i], active)), chipTotals: chipCounts(all, active) };
  }, [state, base, dq, status, sort, vendorFilter, payFilter, quick, encrypted, period, minText, minCur, catFilter, tagFilter]);

  const pageCount = printing ? 1 : Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(requestedPage, pageCount);
  const pageRows = useMemo(() => rows.slice((page - 1) * pageSize, printing ? rows.length : page * pageSize), [rows, page, printing]);

  // A new search starts again at page 1. The other filters drop the page number themselves.
  const lastSearch = useRef(dq);
  useEffect(() => {
    if (lastSearch.current === dq) return;
    lastSearch.current = dq;
    const next = new URLSearchParams(window.location.search);
    if (!next.has("page")) return;
    next.delete("page");
    window.history.replaceState(null, "", `/invoices${next.toString() ? `?${next}` : ""}`);
  }, [dq]);
  // First, last and the pages either side of this one; 0 marks a gap.
  const pageLinks = Array.from({ length: pageCount }, (_, i) => i + 1).filter((n) => n === 1 || n === pageCount || Math.abs(n - page) <= 1)
    .flatMap((n, i, all) => (i && n - all[i - 1] > 1 ? [0, n] : [n]));

  const sel = useSelection(rows.map((r) => r.invoice.id));
  // Extra filters stay folded until asked for, but open by themselves when one is already narrowing the list.
  const [filtersShown, setFiltersShown] = useState<boolean | null>(null);
  const narrowed = Boolean(vendorFilter || payFilter || quick || period || minText || catFilter || tagFilter) || status === "clear" || status === "credits";
  const filtersOpen = filtersShown ?? narrowed;
  // Money at stake per currency (never summed across currencies); duplicate-counting of overlapping findings is handled in the selector.
  const stakeAll = useMemo(() => atStakeByCurrency(state, audits), [state, audits]);
  const stake = { top: stakeAll.totals[0] ? ([stakeAll.totals[0].currency, stakeAll.totals[0].amount] as const) : undefined, others: stakeAll.totals.slice(1).map((t) => formatMoney(t.amount, t.currency)), tone: stakeAll.tone };

  const split = useMemo(() => {
    const t = stakeSplit(state, audits)[0];
    if (!t) return null;
    const m = (v: typeof t.total) => formatMoney(v.toFixed(2), t.currency);
    // Same three buckets as Disputes: a drafted case is not "disputed", and not "not disputed" either.
    return [`${m(t.disputed)} disputed`, ...(t.drafted.gt(0) ? [`${m(t.drafted)} drafted, not sent`] : []), `${m(t.noCase)} not disputed yet`].join(" · ");
  }, [state, audits]);

  // Month totals span all pages, so a month split across two pages shows the same honest count on both.
  const monthCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) { const l = monthLabel(r.invoice.date); m.set(l, (m.get(l) ?? 0) + 1); }
    return m;
  }, [rows]);

  // Group by month when sorted by date, so the list reads like a statement; other sorts stay flat.
  const groups = useMemo(() => {
    const indexed = pageRows.map((row, i) => ({ ...row, i }));
    if (sort !== "date_desc" && sort !== "date_asc") return [{ label: "", items: indexed }];
    const out: { label: string; items: typeof indexed }[] = [];
    for (const row of indexed) {
      const label = monthLabel(row.invoice.date);
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(row); else out.push({ label, items: [row] });
    }
    return out;
  }, [pageRows, sort]);

  return (
    <div className="mx-auto max-w-3xl lg:max-w-none">
      <header className="mb-4 flex items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight">Bills</h1>
        <GooeyPlus label="Add a bill" direction="down" step={58} className="size-12 lg:hidden" actions={[{ href: "/invoices/new", label: "Check a bill", icon: FileText }, { href: "/phone", label: "Send from phone", icon: Smartphone }]} />
      </header>

      {state.invoices.length === 0 ? (
        <EmptyState icon={FileText} title="No bills yet" action={<LinkButton href="/invoices/new" variant="primary">Check a bill</LinkButton>}>Your bill history starts here. Add a bill to start checking for overcharges.</EmptyState>
      ) : (
        <>
          <div className="mb-4">
            <BillHealth clear={counts.clear} review={counts.attention - counts.overdue} overdue={counts.overdue} stake={stake.top ? formatMoney(stake.top[1], stake.top[0]) : null} split={split} others={stake.others} onReview={() => set("status", "attention")} />
          </div>

          <section aria-label="Invoice register" className={cn(card, "p-5 sm:p-6")}>
            <div className="mb-4 flex min-h-11 flex-wrap items-start justify-between gap-2">
            <h2 className="font-heading text-base font-semibold leading-5">Bill register</h2>
            <div data-no-print className="ml-auto flex flex-wrap items-center justify-end gap-2">
              <SavedViews scope="invoices" current={{ status: status === "all" ? "" : status, vendor: vendorFilter, pay: payFilter, period, min: minText, cur: minText ? minCur : "", sort: sort === "date_desc" ? "" : sort, quick, cat: catFilter, tag: tagFilter }} onApply={(f) => { setQ(""); setMany({ status: "", vendor: "", pay: "", period: "", min: "", cur: "", sort: "", quick: "", cat: "", tag: "", ...f }); }} />
              <button type="button" aria-pressed={sel.on} onClick={sel.toggleMode} className="ml-auto inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full px-3 text-sm font-semibold leading-none text-primary">{sel.on ? "Done selecting" : "Select"}</button>
            </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1 -translate-y-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <DissolveGhost text={dissolve.ghost} className="right-10 left-10" />
                <input aria-label="Search invoices" type="search" enterKeyHint="search" placeholder="Search" value={q} onChange={(event) => setQ(event.target.value)} className="h-11 w-full min-w-0 rounded-full bg-muted pr-10 pl-10 text-sm outline-none transition-shadow placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden" />
                {q && <button type="button" onClick={dissolve.clear} aria-label="Clear search" className="absolute top-1/2 right-0.5 grid size-9 -translate-y-1/2 place-items-center rounded-full text-muted-foreground active:scale-90"><X className="size-4" aria-hidden /></button>}
              </div>
              <span className="hidden sm:contents"><SortMenu value={sort} onChange={(v) => set("sort", v)} /></span>
              <button type="button" data-filter-focus aria-expanded={filtersOpen} aria-controls="more-filters" onClick={() => setFiltersShown(!filtersOpen)} className="inline-flex h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-muted px-3.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"><SlidersHorizontal className="size-4" aria-hidden />Filter</button>
            </div>

            <div role="group" aria-label="Filter invoices by status" className="mt-3 flex flex-wrap gap-2">
              {FILTERS.filter((f) => f.value === "all" || f.value === "attention" || (filtersOpen && (f.value !== "credits" || counts.credits > 0))).map((f) => {
                const active = status === f.value;
                return (
                  <motion.button key={f.value} type="button" aria-pressed={active} whileTap={{ scale: 0.94 }} onClick={() => set("status", f.value)}
                    className={cn("relative inline-flex h-11 flex-auto cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs leading-none sm:flex-none sm:px-3.5 font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", active ? "text-foreground" : "bg-muted text-foreground")}>
                    {active && <motion.span layoutId="inv-chip" className="absolute inset-0 rounded-full bg-card ring-2 ring-foreground ring-inset" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
                    <span className="relative">{f.label}</span><span className="num relative text-xs">{counts[f.value]}</span>
                  </motion.button>
                );
              })}
            </div>

            {filtersOpen && (
              <div id="more-filters">
            <div className="mt-2 sm:hidden"><SortMenu value={sort} onChange={(v) => set("sort", v)} /></div>
            <QuickChips active={chips} counts={chipTotals} onChange={(next) => set("quick", next.join(","))} />

            <div className="mt-2 grid grid-cols-2 gap-2 lg:flex lg:[&>label]:w-56">
              <label className="min-w-0"><span className="sr-only">Filter by vendor</span>
                <SelectMenu compact label="Filter by vendor" value={vendorFilter} onChange={(v) => set("vendor", v && vendorAddress(v))} options={[{ value: "", label: "All vendors" }, ...[...state.vendors].sort((a, b) => a.name.localeCompare(b.name)).map((v) => ({ value: v.id, label: v.name }))]} /></label>
              <label className="min-w-0"><span className="sr-only">Filter by category</span>
                <SelectMenu compact label="Filter by category" value={catFilter} onChange={(v) => set("cat", v)} options={[{ value: "", label: "All categories" }, { value: UNCODED, label: "No category yet" }, ...catOptions.map((o) => ({ value: o, label: o }))]} /></label>
              {tagChoices.length > 0 && <label className="min-w-0"><span className="sr-only">Filter by tag</span>
                <SelectMenu compact label="Filter by tag" value={tagFilter} onChange={(v) => set("tag", v)} options={[{ value: "", label: "All tags" }, ...tagChoices.map((o) => ({ value: o, label: o }))]} /></label>}
              <label className="min-w-0"><span className="sr-only">Filter by payment status{status === "credits" ? " (not available for credit notes, which are not payable)" : ""}</span>
                <SelectMenu compact label="Filter by payment status" disabled={status === "credits"} title={status === "credits" ? "Credit notes are not payable, so payment status does not apply" : undefined} value={payFilter} onChange={(v) => set("pay", v)} options={[{ value: "", label: "Any payment" }, { value: "unpaid", label: "Unpaid" }, { value: "overdue", label: "Overdue" }, { value: "paid", label: "Paid (set by you)" }]} /></label>
              <label className="min-w-0"><span className="sr-only">Filter by date</span>
                <SelectMenu compact label="Filter by date" value={period} onChange={(v) => set("period", v)} options={PERIODS.map((p) => ({ ...p }))} /></label>
              <input aria-label={`Total over (${minCur})`} inputMode="decimal" placeholder={`Over (${minCur})`} value={minText} onChange={(e) => setMany({ min: e.target.value, cur: e.target.value ? minCur : "" })} aria-invalid={Boolean(minText.trim()) && min === null}
                className="h-11 w-full min-w-0 rounded-full bg-muted px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:ring-2 aria-invalid:ring-bad lg:w-36" />
            </div>
            {minText.trim() && min === null && <p role="status" className="mt-1 text-xs text-bad">Enter an amount such as 100 or 99,50. The amount filter is off.</p>}

              </div>
            )}
            {sel.on && <InvoiceBulkBar state={state} audits={audits} listed={rows.map((r) => r.invoice)} sel={sel} />}

            {rows.length > 0 && (q.trim() || status !== "all" || vendorFilter || payFilter || minText || quick || catFilter || tagFilter || (period && period !== "all")) && (
              <button type="button" onClick={clearFilters} className="mt-2 min-h-11 cursor-pointer text-sm font-semibold text-primary hover:underline">Reset filters</button>
            )}
            {status === "credits" && (
              <div role="status" className="mt-4 rounded-xl bg-muted px-4 py-3 text-sm">
                {creditsToDo.length === 0
                  ? <p>Every credit note is confirmed applied or refunded.</p>
                  : <p><strong>{creditsToDo.length} credit note{creditsToDo.length === 1 ? " needs" : "s need"} you.</strong> {creditsToDo.filter((p) => p.status === "unmatched").length > 0 && <>{creditsToDo.filter((p) => p.status === "unmatched").length} not matched to a bill. </>}Open one to match it and confirm whether it was applied or refunded. Still unaccounted for: <span className="num font-semibold">{formatBalances(creditBalanceByCurrency(creditsToDo))}</span>. Credit notes are never counted in spending or amounts to pay.</p>}
              </div>
            )}
            {filtersOpen && <PeriodBreakdown rows={rows} />}
            {rows.length === 0 ? (
              <EmptyState icon={Search} title="Nothing matches that" action={<button type="button" onClick={clearFilters} className={buttonClass("primary")}>Clear filters</button>}>Try a different search or filter.</EmptyState>
            ) : (
              <>
                <div className="mt-5 space-y-2 md:hidden print:hidden">
                  {groups.map((g) => (
                    <div key={g.label || "all"}>
                      {g.label && <div className="mb-2 flex items-center justify-between rounded-lg bg-muted px-3.5 py-2.5 text-xs text-muted-foreground"><span>{g.label}</span><span className="num">{monthCounts.get(g.label) ?? g.items.length} {(monthCounts.get(g.label) ?? g.items.length) === 1 ? "invoice" : "invoices"}</span></div>}
                      <ul aria-label={g.label ? `Invoices, ${g.label}` : "Invoices"}>
                        {g.items.map(({ invoice, classification, finding, amountAtRisk, hidden, i }) => (
                          <MotionItem key={invoice.id} i={i}>
                            <div className="flex items-center gap-1">
                            {sel.on && <RowCheck checked={sel.ids.has(invoice.id)} onChange={() => sel.toggle(invoice.id)} label={`Select ${invoice.vendorName} ${invoice.number}`} />}
                            <div className="min-w-0 flex-1">
                            {(() => {
                              const credit = creditPos.get(invoice.id)?.status;
                              const overdue = !invoice.isCredit && !isSimulated(invoice) && paymentStatusAt(invoice) === "overdue";
                              const flagged = !invoice.isCredit && !isSimulated(invoice) && classification !== "CLEAR";
                              const Mark = invoice.isCredit ? ArrowDownLeft : overdue ? Clock3 : flagged || isSimulated(invoice) ? AlertCircle : Check;
                              const word = invoice.isCredit ? `Credit, ${credit === "settled" ? "settled" : credit === "unmatched" ? "unmatched" : "to confirm"}` : isSimulated(invoice) ? "Simulated" : overdue ? "Overdue" : flagged ? "Review" : invoice.paymentStatus === "paid" ? "Paid" : "Unpaid";
                              return (
                                <Link href={`/invoices/${invoice.id}`} className="flex items-center gap-3 py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-muted">
                                  <span aria-hidden className={cn("grid size-12 shrink-0 place-items-center rounded-lg", overdue ? "bg-bad-bg text-bad" : flagged || isSimulated(invoice) || invoice.isCredit ? "bg-warn-bg text-warn" : "bg-ok-bg text-ok")}><Mark className="size-5" /></span>
                                  <span className="min-w-0 flex-1">
                                    <span className="block break-words text-[0.9375rem] font-semibold">{invoice.vendorName}{invoice.medical && <HeartPulse className="ml-1.5 inline size-3.5" aria-label="Medical" />}</span>
                                    <span className="num block break-words text-xs text-muted-foreground">{invoice.extraction === "mock" && <span className="mr-1 font-semibold text-warn">Simulated:</span>}{invoice.number}, {fmtDate(invoice.date)}</span>
                                    {finding && finding.expected && finding.actual && finding.expected.length <= 32 && finding.actual.length <= 32 && <span data-testid="row-evidence" className="num block break-words text-xs text-muted-foreground">Expected {finding.expected}, billed {finding.actual}</span>}
                                    {finding && <span data-testid="row-risk" className={cn("num block break-words text-xs font-medium", classification === "LIKELY_ERROR" ? "text-bad" : "text-warn")}>{amountAtRisk.gt(0) ? `${formatMoney(amountAtRisk, invoice.currency)} possible overcharge` : finding.title}</span>}
                                  </span>
                                  <span className="shrink-0 text-right">
                                    <span className="num block font-heading text-base font-semibold">{formatMoney(invoice.total, invoice.currency)}</span>
                                    <span className={cn("block text-xs font-medium", overdue ? "text-bad" : flagged ? "text-warn" : "text-muted-foreground")}>{word}</span>
                                  </span>
                                </Link>
                              );
                            })()}
                            <HiddenFindings invoiceId={invoice.id} summary={hidden} currency={invoice.currency} className="mb-2 mt-1" />
                            </div>
                            </div>
                          </MotionItem>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>

              <div className="hidden overflow-x-auto md:block print:block print:overflow-visible">
                <table className="w-full min-w-[720px] text-sm print:min-w-0">
                  <caption className="sr-only">Invoices and audit results</caption>
                  <thead className="text-left text-xs text-muted-foreground"><tr>{sel.on && <th scope="col" data-no-print className="w-11"><span className="sr-only">Select</span></th>}<th scope="col" className="px-5 pt-4 pb-2 font-medium">Invoice</th><th scope="col" className="px-3 pt-4 pb-2 font-medium">Finding</th><th scope="col" className="px-3 pt-4 pb-2 text-right font-medium">Total</th><th scope="col" className="px-5 pt-4 pb-2 font-medium">Result</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {pageRows.map(({ invoice, classification, finding, amountAtRisk, hidden }, i) => (
                      <MotionRow key={invoice.id} i={i} href={`/invoices/${invoice.id}`} className="group cursor-pointer transition-colors hover:bg-primary-soft/35">
                        {sel.on && <td data-no-print className="pl-2" onClick={(e) => e.stopPropagation()}><RowCheck checked={sel.ids.has(invoice.id)} onChange={() => sel.toggle(invoice.id)} label={`Select ${invoice.vendorName} ${invoice.number}`} /></td>}
                        <td className="px-5 py-4"><Link href={`/invoices/${invoice.id}`} className="font-semibold text-ink hover:text-primary hover:underline">{invoice.vendorName}</Link>{invoice.medical && <span className="ml-2"><span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 text-xs font-semibold text-foreground ring-1 ring-primary/30"><HeartPulse className="size-3" aria-hidden />Medical</span></span>}<div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground"><span>{invoice.number}, {fmtDate(invoice.date)}</span>{invoice.extraction === "mock" ? <Pill tone="warn" title="Figures are a scripted demo example, not read from your file">Simulated</Pill> : invoice.source === "upload" && <Pill tone="primary">Uploaded</Pill>}</div></td>
                        <td className="max-w-[320px] px-3 py-4"><p className="truncate text-sm text-ink">{invoice.isCredit ? "Credit note, not payable, not counted as spend" : finding?.title ?? "Nothing flagged"}</p>{!invoice.isCredit && paymentStatusAt(invoice) === "overdue" && <p className="mt-0.5 text-xs font-medium text-bad">Overdue</p>}<HiddenFindings invoiceId={invoice.id} summary={hidden} currency={invoice.currency} className="mt-1.5 max-w-xs" /></td>
                        <td className="num px-3 py-4 text-right"><span className={cn("font-semibold", invoice.isCredit && "text-ok")}>{formatMoney(invoice.total, invoice.currency)}</span>{invoice.isCredit && <p className="mt-0.5 text-xs font-medium text-ok">credit to you</p>}{amountAtRisk.gt(0) && <p data-testid="row-risk" className={cn("mt-0.5 text-xs font-medium", classification === "LIKELY_ERROR" ? "text-bad" : "text-warn")}>{formatMoney(amountAtRisk, invoice.currency)} possible overcharge</p>}</td>
                        <td className="px-5 py-4"><Link href={`/invoices/${invoice.id}`} className="inline-flex items-center gap-2">{invoice.isCredit ? (creditPos.get(invoice.id) ? <CreditStatusPill status={creditPos.get(invoice.id)!.status} /> : <Pill tone="info">Credit note</Pill>) : isSimulated(invoice) ? <Pill tone="bad">Simulated</Pill> : <ClassBadge value={classification} size="sm" />}<ArrowUpRight className="size-3.5 text-subtle opacity-0 transition-opacity group-hover:opacity-100" aria-hidden /></Link></td>
                      </MotionRow>
                    ))}
                  </tbody>
                </table>
              </div>
              {rows.length > pageSize && !printing && (
                <nav aria-label="Bill pages" data-no-print className="mt-4 flex flex-col items-center gap-2 px-1 py-1 md:flex-row md:justify-between">
                  <p className="num text-xs text-muted-foreground" role="status">{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, rows.length)} of {rows.length}</p>
                  <div className="flex flex-wrap items-center justify-center gap-1">
                    <button type="button" aria-label="Previous page" onClick={() => set("page", String(page - 1))} disabled={page === 1} className="inline-flex h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-sm font-medium transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 bg-muted"><ChevronLeft className="size-4" aria-hidden /></button>
                    {pageLinks.map((n, i) => n === 0
                      ? <span key={`gap-${i}`} aria-hidden className="px-1 text-muted-foreground">…</span>
                      : <button key={n} type="button" aria-label={`Page ${n}`} aria-current={n === page ? "page" : undefined} onClick={() => set("page", String(n))} className={cn("num inline-flex h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-sm font-medium transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-40", n === page ? "bg-primary text-primary-foreground" : "bg-muted")}>{n}</button>)}
                    <button type="button" aria-label="Next page" onClick={() => set("page", String(page + 1))} disabled={page === pageCount} className="inline-flex h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-sm font-medium transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 bg-muted"><ChevronRight className="size-4" aria-hidden /></button>
                  </div>
                </nav>
              )}
              </>
            )}
          </section>
          <BillPatterns />
        </>
      )}
    </div>
  );
}
