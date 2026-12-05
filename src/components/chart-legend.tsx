"use client";
import { useState } from "react";
import { cn } from "@/lib/cn";

export interface LegendItem { key: string; label: string; swatch: string }

/** Which series are hidden. Charts keep their scale and size, so toggling never moves anything. */
export function useHidden() {
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  return { hidden, toggle: (k: string) => setHidden((s) => { const n = new Set(s); if (!n.delete(k)) n.add(k); return n; }) };
}

export function ChartLegend({ items, hidden, onToggle }: { items: LegendItem[]; hidden: Set<string>; onToggle: (key: string) => void }) {
  return (
    <div role="group" aria-label="Show or hide chart series" className="flex flex-wrap gap-x-1">
      {items.map((i) => (
        <button key={i.key} type="button" aria-pressed={!hidden.has(i.key)} onClick={() => onToggle(i.key)}
          className={cn("inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11", hidden.has(i.key) ? "text-muted-foreground line-through opacity-60" : "text-foreground")}>
          <span aria-hidden className={cn("size-2.5 rounded-sm", i.swatch)} />{i.label}
        </button>
      ))}
    </div>
  );
}
