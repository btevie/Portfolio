"use client";
import { useRef, useState, type ReactNode } from "react";
import { Pencil } from "lucide-react";
import { actions } from "@/lib/data/store";
import { readField } from "@/lib/bill-ops";
import { CURRENCIES } from "@/lib/currencies";
import { neighbourIndex } from "@/lib/inline-nav";
import type { Invoice } from "@/lib/types";
import { cn } from "@/lib/cn";

/**
 * Click a figure to change it where it stands. Enter or leaving the box saves, Escape puts it back, and Tab / Shift+Tab save and
 * open the next / previous editable figure so a whole bill can be corrected from the keyboard. The audit and every total recompute
 * from the saved value straight away, the original read stays beside it ("edited by you"), and undo is in the toast and in Undo/Redo.
 */
export function InlineValue({ inv, field, label, children, kind = "text", className, pencilOnly }: { inv: Invoice; field: string; label: string; children: ReactNode; kind?: "text" | "date" | "amount" | "currency"; className?: string; pencilOnly?: boolean }) {
  const current = readField(inv, field) ?? "";
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(current);
  const [error, setError] = useState("");
  const done = useRef(false); // Enter saves and then blurs: the blur must not save a second time
  const edit = inv.edits?.[field];
  const open = () => { done.current = false; setV(current); setError(""); setEditing(true); };
  /** Saves; true when the box closed (saved, unchanged, or already closed), false when it stays open with an error. */
  function save(next: string): boolean {
    if (done.current) return true;
    if (next.trim() === current) { done.current = true; setEditing(false); return true; }
    const err = actions.editInvoiceField(inv.id, field, next);
    if (err) { setError(err); return false; } // stay open, say why
    done.current = true; setEditing(false);
    return true;
  }
  /** After a save, give focus back (Enter) or open the neighbouring figure (Tab). */
  function moveFrom(step: -1 | 0 | 1) {
    requestAnimationFrame(() => {
      const all = [...document.querySelectorAll<HTMLButtonElement>("[data-inline-field]")].filter((el) => !el.disabled && el.getClientRects().length > 0);
      const at = all.findIndex((el) => el.dataset.inlineField === field);
      const to = step === 0 ? at : neighbourIndex(at, all.length, step);
      if (step === 0 || to < 0) all[at]?.focus(); else all[to].click(); // at either end, stay put instead of wrapping
    });
  }
  if (editing) {
    const common = { id: `inline-${field}`, "aria-label": label, autoFocus: true, onBlur: () => save(v), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); if (save(v)) moveFrom(0); } else if (e.key === "Tab") { e.preventDefault(); if (save(v)) moveFrom(e.shiftKey ? -1 : 1); } else if (e.key === "Escape") { done.current = true; setEditing(false); } } };
    return (
      <span className={cn("inline-grid gap-1", className)}>
        {kind === "currency"
          ? <select {...common} className="min-h-9 rounded-md border border-line-strong bg-background px-2 text-sm" value={v.toUpperCase()} onChange={(e) => { setV(e.target.value); save(e.target.value); }}>{CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          : <input {...common} type={kind === "date" ? "date" : "text"} inputMode={kind === "amount" ? "decimal" : undefined} className="num min-h-9 w-full min-w-24 rounded-md border border-line-strong bg-background px-2 text-sm" value={v} onChange={(e) => setV(e.target.value)} />}
        {error && <span role="alert" className="text-xs text-bad">{error}</span>}
      </span>
    );
  }
  const mark = edit ? <span className="ml-1 text-xs text-muted-foreground" title={`Read as ${edit.from}`}>edited</span> : null;
  if (pencilOnly) return <span className={className}>{children}{mark}<button type="button" data-inline-field={field} onClick={open} aria-label={`Edit ${label}`} className="ml-1 inline-grid size-7 cursor-pointer place-items-center rounded-md align-middle text-muted-foreground hover:bg-muted hover:text-foreground"><Pencil className="size-3.5" aria-hidden /></button></span>;
  return <span className={className}><button type="button" data-inline-field={field} onClick={open} aria-label={`Edit ${label}: ${current}`} title="Click to edit" className="-mx-1 cursor-text rounded-md px-1 text-left decoration-dotted underline-offset-4 hover:bg-muted hover:underline focus-visible:outline-2">{children}</button>{mark}</span>;
}
