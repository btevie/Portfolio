"use client";
import { useBusinessTools } from "@/lib/prefs";
import { CuteScan } from "@/components/ui/cute-icons";
import { markBackedUp } from "@/lib/backup";
import { casesCsv, invoicesCsv } from "@/lib/bulk";
import { todayISO } from "@/lib/calendar-date";
import { vaultEnabled } from "@/lib/data/vault-session";
import { downloadBlob } from "@/lib/download";
import { workspaceFile } from "@/lib/guard/sovereignty";
import { leverageSnapshot } from "@/lib/leverage-store";
import { getMoneyState } from "@/lib/money/store";
import { subActions } from "@/lib/subs/store";
import { notify } from "@/lib/toast";
import { isTypingTarget } from "@/lib/keys";
import { useRouter } from "next/navigation";
import { BUSINESS_ROUTES, ROUTES } from "@/lib/nav";
import { setSearch } from "@/lib/search-intent";
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCheck, Download, FileSpreadsheet, FileText, Filter, LayoutDashboard, ListChecks, Lock, PiggyBank, Search, Settings, Store, type LucideIcon, Upload, Wallet } from "lucide-react";
import { openFrontier3 } from "@/components/quant/frontier3-open";
import { openFrontier4 } from "@/components/quant/frontier4-open";
import { useAppState } from "@/lib/data/store";
import { cn } from "@/lib/cn";
import { requestPaid } from "@/components/pay-guard";
import { vendorHref } from "@/lib/private-ref";

type Item = { id: string; label: string; hint?: string; /** Extra words that find this command without being shown. */ keywords?: string; icon: LucideIcon; run: () => void };

const OPEN = "overbill:palette";
/** Opens search from a button, with any words already typed. */
export const openPalette = (words = "") => window.dispatchEvent(new CustomEvent(OPEN, { detail: words }));

/** A fresh address for each ask, so asking for the same proof twice opens it twice. */
const again = () => `&at=${Date.now()}`;

const ICONS: Record<string, LucideIcon | typeof CuteScan> = { check: CuteScan, home: LayoutDashboard, bills: FileText, todo: ListChecks, triage: ListChecks, findings: ListChecks, vendors: Store, disputes: PiggyBank, pay: Wallet, close: Wallet, settings: Settings, forensics: FileSpreadsheet, books: FileSpreadsheet };

/** ⌘K / Ctrl+K: jump to a page, vendor or invoice, check a bill, or mark one paid. */
export function CommandPalette() {
  const router = useRouter();
  const state = useAppState();
  const business = useBusinessTools();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const show = (e: Event) => { setQ((e as CustomEvent<string>).detail ?? ""); setAt(0); setOpen(true); };
    window.addEventListener(OPEN, show);
    return () => window.removeEventListener(OPEN, show);
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !e.repeat && !e.isComposing && e.key.toLowerCase() === "k") {
        if (isTypingTarget(e.target) && !(e.target as HTMLElement).closest('[aria-label="Command palette"]')) return; // typing keeps its own keys
        e.preventDefault(); setOpen((v) => !v); setQ(""); setAt(0); }
      else if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => before?.focus?.(); // closing puts focus back where it was
  }, [open]);
  useEffect(() => { if (open) document.getElementById(`cmd-${at}`)?.scrollIntoView({ block: "nearest" }); }, [open, at]);

  const items = useMemo<Item[]>(() => {
    const go = (href: string) => () => router.push(href);
    const pages: Item[] = [
      ...ROUTES.filter((r) => business || !BUSINESS_ROUTES.has(r.id)).map((r) => ({ id: `p-${r.id}`, label: r.label, keywords: r.keywords, icon: ICONS[r.id] ?? FileText, run: go(r.href) })),
      { id: "p-acc", label: "Export findings for your accountant", hint: "Data", icon: FileSpreadsheet, run: go("/data") },
      { id: "p-bak", label: "Download a backup", hint: "Data", icon: Download, run: go("/data") },
    ];
    const filters: Item[] = [
      { id: "f-attention", label: "Show bills that need checking", hint: "Filter", keywords: "flagged review errors", icon: Filter, run: go("/invoices?status=attention") },
      { id: "f-overdue", label: "Show overdue bills", hint: "Filter", keywords: "late due", icon: Filter, run: go("/invoices?pay=overdue") },
      { id: "f-unpaid", label: "Show unpaid bills", hint: "Filter", keywords: "open", icon: Filter, run: go("/invoices?pay=unpaid") },
      { id: "f-paid", label: "Show paid bills", hint: "Filter", icon: Filter, run: go("/invoices?pay=paid") },
      { id: "f-credits", label: "Show credit notes", hint: "Filter", keywords: "refund", icon: Filter, run: go("/invoices?status=credits") },
      { id: "f-clear", label: "Show all bills", hint: "Filter", keywords: "clear reset filters", icon: Filter, run: go("/invoices") },
    ];
    const day = todayISO();
    const exports: Item[] = [
      { id: "x-bills", label: "Export bills as CSV", hint: "Export", keywords: "download spreadsheet invoices", icon: Download, run: () => downloadBlob(invoicesCsv(state.invoices), `overbill-bills-${day}.csv`, "text/csv") },
      { id: "x-disputes", label: "Export disputes as CSV", hint: "Export", keywords: "download spreadsheet cases", icon: Download, run: () => downloadBlob(casesCsv(state.recovery), `overbill-disputes-${day}.csv`, "text/csv") },
      { id: "x-backup", label: "Export a full backup", hint: "Export", keywords: "download json everything", icon: Download, run: () => { downloadBlob(workspaceFile(state, subActions.read(), getMoneyState(), leverageSnapshot()), `overbill-backup-${day}.json`, "application/json"); markBackedUp(); } },
    ];
    const lock: Item = vaultEnabled()
      ? { id: "a-lock", label: "Lock the vault", hint: "Security", keywords: "lock now password privacy", icon: Lock, run: () => void import("@/components/lock-gate").then((m) => m.lockNow()).then((ok) => { if (!ok) notify({ message: "Not locked: your latest changes could not be saved yet. Try again in a moment.", tone: "bad" }); }) }
      : { id: "a-lock", label: "Lock the vault", hint: "Set a password first", keywords: "lock now password privacy encrypt", icon: Lock, run: go("/settings?tab=privacy") };
    const vendors: Item[] = state.vendors.map((v) => ({ id: `v-${v.id}`, label: `Go to ${v.name}`, hint: "Vendor", icon: Store, run: go(vendorHref(v.id)) }));
    const bills = state.invoices.filter((i) => !i.isCredit && !i.voided);
    const invoices: Item[] = bills.map((i) => ({ id: `i-${i.id}`, label: `${i.vendorName} ${i.number}`.trim(), hint: "Bill", icon: FileText, run: go(`/invoices/${i.id}`) }));
    const pay: Item[] = bills.filter((i) => i.paymentStatus !== "paid").map((i) => ({ id: `m-${i.id}`, label: `Mark paid: ${i.vendorName} ${i.number}`.trim(), hint: "Action", icon: CheckCheck, run: () => requestPaid(i.id) }));
    const cases: Item[] = state.recovery.filter((r) => r.status !== "dismissed").map((r) => ({ id: `c-${r.id}`, label: `Dispute: ${r.vendorName} ${r.title}`, hint: "Dispute", icon: PiggyBank, run: go(`/disputes?case=${encodeURIComponent(r.id)}`) }));
    // Technical proof is always running; these commands open it on a bill.
    const target = bills.find((i) => i.paymentStatus !== "paid") ?? bills[0];
    const forensic = (check?: "3" | "4") => router.push(`/invoices/${target!.id}?proof=1${check ? `&check=${check}` : ""}${again()}`);
    if (target) pages.push(
      { id: "p-quant", label: "Open audit proof for this bill", hint: "Audit", icon: FileText, run: () => forensic() },
      { id: "p-quant3", label: "Open detailed line-pattern checks", hint: "Audit", icon: FileText, run: () => { openFrontier3(); forensic("3"); } },
      { id: "p-quant4", label: "Open long-term billing checks", hint: "Audit", icon: FileText, run: () => { openFrontier4(); forensic("4"); } },
    );
    // Bills come before "Mark paid": Enter on a name opens the bill, it does not record a payment.
    return [...pages, ...filters, ...exports, lock, ...vendors, ...invoices, ...cases, ...pay];
  }, [state, router, business]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    // "filter overdue > 50" jumps to the list with those filters on.
    const f = /^>?\s*filter\b(.*)$/.exec(t);
    if (f) {
      const over = />\s*(\d+(?:\.\d+)?)/.exec(f[1])?.[1];
      const pay = ["overdue", "unpaid", "paid"].find((w) => new RegExp(`\\b${w}\\b`).test(f[1]));
      const query = [pay && `pay=${pay}`, over && `min=${over}`].filter(Boolean).join("&");
      if (query) return [{ id: "p-filter", label: `Show ${[pay, over && `above ${over}`].filter(Boolean).join(", ")} bills`, icon: Search, run: () => router.push(`/invoices?${query}`) }];
    }
    if (!t) { const first = ["p-check", "p-home", "p-bills", "p-todo", "p-vendors", "p-disputes", "f-attention", "f-overdue", "x-bills", "a-lock"]; return first.map((id) => items.find((i) => i.id === id)).filter((i): i is Item => Boolean(i)); }
    const words = t.split(/\s+/);
    const has = (text: string) => words.every((w) => text.toLowerCase().includes(w));
    // What the label says comes first; hidden keywords only fill in behind it.
    const found = [...items.filter((i) => has(i.label)), ...items.filter((i) => !has(i.label) && i.keywords && has(`${i.label} ${i.keywords}`))].slice(0, 7);
    // The list itself also matches amounts, dates and finding titles. The words stay in memory, never in the address.
    const text = q.trim();
    return [...found, { id: "s-bills", label: `Search bills for “${text}”`, icon: Search, run: () => { setSearch("invoices", text); router.push("/invoices"); } }];
  }, [items, q, router]);

  const hits = shown.filter((i) => i.id !== "s-bills"); // the "search bills" fallback is always there, so it is not a match
  if (!open) return null;
  const pick = (i?: Item) => { if (!i) return; setOpen(false); i.run(); };
  return (
    <div className="fixed inset-0 z-[80] grid place-items-start justify-items-center bg-black/60 px-4 pt-[15vh]" onPointerDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div role="dialog" aria-modal="true" aria-label="Command palette" className="w-full max-w-lg overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl">
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="size-4 text-muted-foreground" aria-hidden />
          <input ref={input} value={q} aria-label="Type a command" aria-controls="cmd-list" aria-activedescendant={shown[at] ? `cmd-${at}` : undefined} placeholder="Go to a screen, vendor or bill, or mark one paid"
            onChange={(e) => { setQ(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return; // Enter that confirms Chinese/Japanese/Korean input must not run a command
              if (e.key === "Tab") { e.preventDefault(); return; } // arrows move through results; focus stays in the box
              if (e.key === "ArrowDown") { e.preventDefault(); setAt((v) => Math.min(shown.length - 1, v + 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setAt((v) => Math.max(0, v - 1)); }
              else if (e.key === "Enter") { e.preventDefault(); pick(shown[at]); }
            }}
            className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring" />
        </div>
        <p role="status" className="sr-only">{q.trim() ? `${hits.length} result${hits.length === 1 ? "" : "s"}` : ""}</p>
        {hits.length === 0 && <p className="px-3 pt-4 pb-2 text-center text-sm text-muted-foreground">No matching commands</p>}
        <ul id="cmd-list" role="listbox" className="max-h-80 overflow-y-auto p-1.5">
          {shown.map((i, n) => (
            <li key={i.id} id={`cmd-${n}`} role="option" aria-selected={n === at}>
              <button type="button" onMouseEnter={() => setAt(n)} onClick={() => pick(i)}
                className={cn("flex min-h-10 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", n === at && "bg-muted")}>
                <i.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden /><span className="min-w-0 flex-1 truncate">{i.label}</span>{i.hint && <span className="text-xs text-muted-foreground">{i.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
