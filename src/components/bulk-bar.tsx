"use client";
import { useState } from "react";
import { Button, Modal } from "@/components/ui";

export interface BulkAction { id: string; label: string; count: number; confirm?: string; run: () => void }

/** Actions for the ticked rows. Anything that changes data asks once, saying exactly how much it will touch. */
export function BulkBar({ selected, total, onAll, onClear, actions }: { selected: number; total: number; onAll: () => void; onClear: () => void; actions: BulkAction[] }) {
  const [asked, setAsked] = useState<string | null>(null);
  // Looked up again on every render, so confirming acts on what is ticked and listed now, not when the question opened.
  const pending = actions.find((a) => a.id === asked && a.count > 0) ?? null;
  return (
    <div role="region" aria-label="Batch actions" data-no-print className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-muted px-3 py-2">
      <p className="num mr-auto text-sm font-semibold" aria-live="polite">{selected} selected</p>
      <Button size="sm" type="button" onClick={selected === total ? onClear : onAll}>{selected === total ? "Clear all" : `Select all ${total}`}</Button>
      {actions.map((a) => <Button key={a.id} size="sm" type="button" disabled={a.count === 0} onClick={() => (a.confirm ? setAsked(a.id) : a.run())}>{a.label}</Button>)}
      <Modal open={pending !== null} onClose={() => setAsked(null)} title={pending ? `${pending.label}?` : "Confirm"}>
        <p className="text-sm text-muted-foreground">{pending?.confirm}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" onClick={() => setAsked(null)}>Cancel</Button>
          <Button type="button" variant="primary" onClick={() => { pending?.run(); setAsked(null); }}>Confirm</Button>
        </div>
      </Modal>
    </div>
  );
}

export function RowCheck({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <label data-no-print className="grid size-11 shrink-0 cursor-pointer place-items-center" onClick={(e) => e.stopPropagation()}>
      <input type="checkbox" aria-label={label} checked={checked} onChange={onChange} className="size-5 cursor-pointer accent-[var(--primary)]" />
    </label>
  );
}

/** A set of ticked ids, limited to rows that are currently listed: nothing hidden by a filter is ever acted on. */
export function useSelection(visible: string[]) {
  const [on, setOn] = useState(false);
  const [raw, setRaw] = useState<Set<string>>(() => new Set());
  const listed = new Set(visible);
  const ids = new Set([...raw].filter((id) => listed.has(id)));
  return {
    on, ids,
    toggleMode: () => { setOn(!on); setRaw(new Set()); },
    toggle: (id: string) => setRaw((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; }),
    all: () => setRaw(new Set(visible)),
    clear: () => setRaw(new Set()),
  };
}
