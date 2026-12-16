"use client";
import { isTypingTarget } from "@/lib/keys";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCheck, Download, FileSpreadsheet, FileText, ListChecks, PiggyBank, Search, Settings, Store, Upload, Wallet, LayoutDashboard, type LucideIcon } from "lucide-react";
import { openAuditProof } from "@/components/quant/audit-proof-open";
import { openFrontier3 } from "@/components/quant/frontier3-open";
import { openFrontier4 } from "@/components/quant/frontier4-open";
import { useAppState } from "@/lib/data/store";
import { cn } from "@/lib/cn";
import { requestPaid } from "@/components/pay-guard";

type Item = { id: string; label: string; hint?: string; icon: LucideIcon; run: () => void };

/** ⌘K / Ctrl+K: jump to a page, vendor or invoice, check a bill, or mark one paid. */
export function CommandPalette() {
  const router = useRouter();
  const state = useAppState();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);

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
      { id: "p-new", label: "Check a bill", hint: "Paste or upload", icon: Upload, run: go("/invoices/new") },
      { id: "p-dash", label: "Home", icon: LayoutDashboard, run: go("/dashboard") },
      { id: "p-inv", label: "Invoices", icon: FileText, run: go("/invoices") },
      { id: "p-ven", label: "Vendors", icon: Store, run: go("/vendors") },
      { id: "p-rec", label: "Disputes", icon: PiggyBank, run: go("/disputes") },
      { id: "p-pay", label: "Bills to pay", icon: Wallet, run: go("/pay-run") },
      { id: "p-close", label: "Month-end close", icon: Wallet, run: go("/close") },
      { id: "p-forensics", label: "Forensic review", hint: "Contract limits, payment-rail signals, cross-entity checks, clawback dossier", icon: FileSpreadsheet, run: go("/forensics") },
      { id: "p-books", label: "Books and controls", hint: "Retainers, exports, workspaces, change log", icon: FileSpreadsheet, run: go("/books") },
      { id: "p-fq", label: "Findings: ranked list and bulk actions", icon: ListChecks, run: go("/findings") },
      { id: "p-tri", label: "Review queue (triage)", icon: Wallet, run: go("/triage") },
      { id: "p-set", label: "Settings", icon: Settings, run: go("/settings") },
      { id: "p-acc", label: "Export findings for your accountant", hint: "Data", icon: FileSpreadsheet, run: go("/data") },
      { id: "p-bak", label: "Download a backup", hint: "Data", icon: Download, run: go("/data") },
    ];
    const vendors: Item[] = state.vendors.map((v) => ({ id: `v-${v.id}`, label: `Go to ${v.name}`, hint: "Vendor", icon: Store, run: go(`/vendors/${v.id}`) }));
    const bills = state.invoices.filter((i) => !i.isCredit);
    const invoices: Item[] = bills.map((i) => ({ id: `i-${i.id}`, label: `${i.vendorName} ${i.number}`.trim(), hint: "Invoice", icon: FileText, run: go(`/invoices/${i.id}`) }));
    const pay: Item[] = bills.filter((i) => i.paymentStatus !== "paid").map((i) => ({ id: `m-${i.id}`, label: `Mark paid: ${i.vendorName} ${i.number}`.trim(), hint: "Action", icon: CheckCheck, run: () => requestPaid(i.id) }));
    const cases: Item[] = state.recovery.filter((r) => r.status !== "dismissed").map((r) => ({ id: `c-${r.id}`, label: `Dispute: ${r.vendorName} ${r.title}`, hint: "Dispute", icon: PiggyBank, run: go(`/disputes?case=${encodeURIComponent(r.id)}`) }));
    // Technical proof is always running; these commands open it on a bill.
    const target = bills.find((i) => i.paymentStatus !== "paid") ?? bills[0];
    const forensic = (check?: "3" | "4") => { openAuditProof(); router.push(`/invoices/${target!.id}?proof=1${check ? `&check=${check}` : ""}`); };
    if (target) pages.push(
      { id: "p-quant", label: "Open audit proof for this bill", hint: "Audit", icon: FileText, run: () => forensic() },
      { id: "p-quant3", label: "Open detailed line-pattern checks", hint: "Audit", icon: FileText, run: () => { openFrontier3(); forensic("3"); } },
      { id: "p-quant4", label: "Open long-term billing checks", hint: "Audit", icon: FileText, run: () => { openFrontier4(); forensic("4"); } },
    );
    return [...pages, ...vendors, ...pay, ...cases, ...invoices];
  }, [state.vendors, state.invoices, state.recovery, router]);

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
    return (t ? items.filter((i) => t.split(/\s+/).every((w) => i.label.toLowerCase().includes(w))) : items.slice(0, 7)).slice(0, 8);
  }, [items, q, router]);

  if (!open) return null;
  const pick = (i?: Item) => { if (!i) return; setOpen(false); i.run(); };
  return (
    <div className="fixed inset-0 z-[80] grid place-items-start justify-items-center bg-black/60 px-4 pt-[15vh]" onPointerDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div role="dialog" aria-modal="true" aria-label="Command palette" className="w-full max-w-lg overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-2xl">
        <div className="flex items-center gap-2 border-b px-3">
          <Search className="size-4 text-muted-foreground" aria-hidden />
          <input ref={input} value={q} aria-label="Type a command" aria-controls="cmd-list" aria-activedescendant={shown[at] ? `cmd-${at}` : undefined} placeholder="Go to a page, vendor or invoice, or mark a bill paid"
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
        <ul id="cmd-list" role="listbox" className="max-h-80 overflow-y-auto p-1.5">
          {shown.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing matches that.</li>}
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
