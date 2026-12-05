"use client";
import Link from "next/link";
import { FileText, Star, Store } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";
import { useAppState } from "@/lib/data/store";
import { addRecent, quickRefs, togglePin, usePins, type Ref } from "@/lib/prefs";

export function StarButton({ type, id, name }: Ref & { name: string }) {
  const on = usePins().pinned.some((p) => p.type === type && p.id === id);
  return (
    <button type="button" aria-pressed={on} aria-label={`Pin ${name}`} title={on ? "Unpin" : "Pin for quick access"} onClick={() => togglePin({ type, id })}
      className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border border-border bg-card outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11">
      <Star className={cn("size-4", on && "fill-[var(--chart-3)] text-[var(--chart-3)]")} aria-hidden />
    </button>
  );
}

const noop = () => () => {};

/** Up to three quick jumps: pinned first, then recently opened. Also notes which vendor or invoice is being viewed. */
export function QuickStrip({ path }: { path: string }) {
  const state = useAppState();
  const pins = usePins();
  const client = useSyncExternalStore(noop, () => true, () => false);
  const label = (r: Ref) => {
    if (r.type === "vendor") return state.vendors.find((v) => v.id === r.id)?.name;
    const i = state.invoices.find((x) => x.id === r.id);
    return i ? `${i.vendorName} ${i.number}`.trim() : undefined;
  };
  const m = path.match(/^\/(vendors|invoices)\/([^/]+)$/);
  const here: Ref | null = m && m[2] !== "new" ? { type: m[1] === "vendors" ? "vendor" : "invoice", id: decodeURIComponent(m[2]) } : null;
  const known = here ? label(here) !== undefined : false;
  useEffect(() => { if (here && known) addRecent(here); }, [here?.type, here?.id, known]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!client) return null;
  const items = quickRefs(pins, (r) => label(r) !== undefined && !(here && r.type === here.type && r.id === here.id));
  if (!items.length) return null;
  return (
    <nav aria-label="Pinned and recent" data-no-print className={cn(!items.some((r) => r.pinned) && "max-sm:hidden", "mx-auto flex w-full max-w-[1180px] items-center gap-2 overflow-x-auto px-5 pt-3 pb-1 sm:px-6 lg:px-10")}>
      <span className="shrink-0 text-xs text-muted-foreground max-sm:sr-only">Pinned &amp; recent</span>
      {items.map((r) => (
        <Link key={`${r.type}:${r.id}`} href={`/${r.type === "vendor" ? "vendors" : "invoices"}/${encodeURIComponent(r.id)}`} className={cn("inline-flex min-h-9 max-w-56 shrink-0 items-center gap-1.5 rounded-full bg-card px-3 text-xs font-medium outline-none border border-border hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11", !r.pinned && "max-sm:hidden")}>
          {r.pinned ? <Star className="size-3.5 shrink-0 fill-[var(--chart-3)] text-[var(--chart-3)]" aria-label="Pinned" /> : r.type === "vendor" ? <Store className="size-3.5 shrink-0" aria-hidden /> : <FileText className="size-3.5 shrink-0" aria-hidden />}
          <span className="truncate">{label(r)}</span>
        </Link>
      ))}
    </nav>
  );
}
