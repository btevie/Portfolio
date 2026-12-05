"use client";
import { setSearch } from "@/lib/search-intent";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useSyncExternalStore } from "react";
import { UserMenu } from "@/components/user-menu";
import { BackupNudge } from "@/components/backup-nudge";
import { toggleQuantMode, useQuantMode } from "@/components/quant/quant-panel";
import { NotificationBell } from "@/components/notification-bell";

const noop = () => () => {};

/** Desktop top bar: a search box in the middle, and the profile picture at the far right. */
export function TopBar() {
  const router = useRouter();
  const box = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const quant = useQuantMode();
  const mac = useSyncExternalStore(noop, () => /Mac|iPhone|iPad/.test(navigator.platform), () => true);


  return (
    <div className="sticky top-0 z-30 hidden h-14 items-center gap-3 border-b bg-background px-6 lg:flex">
      <form role="search" className="mx-auto w-full max-w-md" onSubmit={(e) => { e.preventDefault(); const t = q.trim(); setSearch("invoices", t); router.push("/invoices"); box.current?.blur(); }}>
        <label htmlFor="top-search" className="sr-only">Quick search</label>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input ref={box} id="top-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search invoices, vendors or findings"
            className="h-10 w-full rounded-lg border border-input bg-card pr-14 pl-10 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" />
          <button type="button" aria-label="Open command palette" onClick={() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }))} className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded px-1 py-1 text-xs text-muted-foreground hover:bg-muted"><kbd className="rounded border px-1.5 py-0.5">{mac ? "⌘ K" : "Ctrl K"}</kbd></button>
        </div>
      </form>
      <button type="button" aria-pressed={quant} onClick={toggleQuantMode} className={`h-9 cursor-pointer rounded-lg border px-3 text-xs font-medium ${quant ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}>Quant</button>
      <BackupNudge />
      <NotificationBell />
      <UserMenu size={44} />
    </div>
  );
}
