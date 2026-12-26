"use client";
import Link from "next/link";
import { FileText, Star, Store } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Reorder } from "framer-motion";
import { cn } from "@/lib/cn";
import { PopStar } from "@/components/ui/fx";
import { useAppState } from "@/lib/data/store";
import { addRecent, quickRefs, reorderPins, togglePin, usePins, type Ref } from "@/lib/prefs";

export function StarButton({ type, id, name }: Ref & { name: string }) {
  const on = usePins().pinned.some((p) => p.type === type && p.id === id);
  return (
    <button type="button" aria-pressed={on} aria-label={`Pin ${name}`} title={on ? "Unpin" : "Pin for quick access"} onClick={() => togglePin({ type, id })}
      className="expand inline-flex h-10 min-w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card px-2.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-11 pointer-coarse:p-0">
      <PopStar on={on} /><span aria-hidden className="expand-label text-xs font-medium">{on ? "Pinned" : "Pin"}</span>
    </button>
  );
}

const noop = () => () => {};

/** Up to three quick jumps: pinned first, then recently opened. Also notes which vendor or invoice is being viewed. */
export function QuickStrip({ path }: { path: string }) {
  const state = useAppState();
  const dragged = useRef(false);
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
  const pinnedItems = items.filter((r) => r.pinned);
  const otherItems = items.filter((r) => !r.pinned);
  const move = (r: Ref, by: number) => { const order = pinnedItems.map(({ type, id }) => ({ type, id })); const i = order.findIndex((x) => x.type === r.type && x.id === r.id), j = i + by; if (i < 0 || j < 0 || j >= order.length) return; [order[i], order[j]] = [order[j], order[i]]; reorderPins(order); };
  const chip = (r: (typeof items)[number]) => (
    <Link key={`${r.type}:${r.id}`} href={`/${r.type === "vendor" ? "vendors" : "invoices"}/${encodeURIComponent(r.id)}`} draggable={false}
      onClick={(e) => { if (dragged.current) e.preventDefault(); }}
      onKeyDown={(e) => { if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight") && r.pinned) { e.preventDefault(); move(r, e.key === "ArrowLeft" ? -1 : 1); } }}
      className={cn("inline-flex min-h-9 max-w-56 shrink-0 items-center gap-1.5 rounded-full bg-card px-3 text-xs font-medium outline-none border border-border hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11", !r.pinned && "max-sm:hidden")}>
      {r.pinned ? <Star className="size-3.5 shrink-0 fill-[var(--chart-3)] text-[var(--chart-3)]" aria-label="Pinned" /> : r.type === "vendor" ? <Store className="size-3.5 shrink-0" aria-hidden /> : <FileText className="size-3.5 shrink-0" aria-hidden />}
      <span className="truncate">{label(r)}</span>
    </Link>
  );
  return (
    <nav aria-label="Pinned and recent" data-no-print className={cn(!items.some((r) => r.pinned) && "max-sm:hidden", "mx-auto flex w-full max-w-[1180px] items-center gap-2 overflow-x-auto px-5 pt-3 pb-1 sm:px-6 lg:px-10")}>
      <span className="shrink-0 text-xs text-muted-foreground max-sm:sr-only">Pinned &amp; recent</span>
      {pinnedItems.length > 1 && (
        // Pins can be dragged into a new order (or moved with Alt + Left / Right). A drag never opens the link.
        <Reorder.Group axis="x" values={pinnedItems} onReorder={(next) => reorderPins(next.map(({ type, id }) => ({ type, id })))} className="flex shrink-0 items-center gap-2">
          {pinnedItems.map((r) => (
            <Reorder.Item key={`${r.type}:${r.id}`} value={r} layout="position" whileDrag={{ scale: 1.06, boxShadow: "0 8px 20px -8px rgb(30 40 70 / 0.35)", zIndex: 5 }} onDragStart={() => { dragged.current = true; }} onDragEnd={() => { setTimeout(() => { dragged.current = false; }, 60); }} className="shrink-0 cursor-grab list-none active:cursor-grabbing">
              {chip(r)}
            </Reorder.Item>
          ))}
        </Reorder.Group>
      )}
      {(pinnedItems.length > 1 ? otherItems : items).map((r) => chip(r))}
    </nav>
  );
}
