"use client";
import { Search } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";
import { openPalette } from "@/components/command-palette";
import { PrivacyToggle } from "@/components/privacy-mode";
import { UserMenu } from "@/components/user-menu";
import { BackupNudge } from "@/components/backup-nudge";
import { NotificationBell } from "@/components/notification-bell";
import { FullscreenToggle } from "@/components/ui/fullscreen-toggle";

const noop = () => () => {};

/** Desktop top bar: a search box in the middle, and the profile picture at the far right. */
export function TopBar({ locked = false }: { locked?: boolean }) {
  const box = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const mac = useSyncExternalStore(noop, () => /Mac|iPhone|iPad/.test(navigator.platform), () => true);
  // This box and ⌘K are one search: what was typed here carries over.
  const open = () => { openPalette(q.trim()); setQ(""); box.current?.blur(); };

  return (
    <div className="sticky top-0 z-30 hidden h-14 items-center gap-3 border-b bg-background px-6 lg:flex">
      <form role="search" className={`mx-auto w-full max-w-md min-w-40 ${locked ? "invisible" : ""}`} onSubmit={(e) => { e.preventDefault(); open(); }}>
        <label htmlFor="top-search" className="sr-only">Quick search</label>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input ref={box} id="top-search" value={q} onChange={(e) => setQ(e.target.value)} onClick={open} placeholder="Search bills, vendors or screens" disabled={locked}
            className="h-10 w-full rounded-xl border border-input bg-card pr-14 pl-10 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" />
          <button type="button" aria-label="Open command palette" onClick={open} disabled={locked} className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded px-1 py-1 text-xs text-muted-foreground hover:bg-muted"><kbd className="rounded border px-1.5 py-0.5">{mac ? "⌘ K" : "Ctrl K"}</kbd></button>
        </div>
      </form>
      <BackupNudge className="min-w-0 shrink-0" />
      <div className="flex shrink-0 items-center gap-2">
        <FullscreenToggle />
        <PrivacyToggle />
        {!locked && <NotificationBell />}
        <UserMenu size={44} />
      </div>
    </div>
  );
}
