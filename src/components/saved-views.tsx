"use client";
import { useState, useSyncExternalStore } from "react";
import { Bookmark, X } from "lucide-react";
import { newId } from "@/lib/ids";
import { addView, NO_VIEWS, readViews, sameFilters, subscribeViews, writeViews, type ViewScope } from "@/lib/saved-views";
import { Button, Field, fieldClass, Modal } from "@/components/ui";
import { cn } from "@/lib/cn";

/** One-click chips for filter combinations the person saved, and a button to save the current one. */
export function SavedViews({ scope, current, onApply, className }: { scope: ViewScope; current: Record<string, string>; onApply: (filters: Record<string, string>) => void; className?: string }) {
  const views = useSyncExternalStore(subscribeViews, readViews, () => NO_VIEWS).filter((v) => v.scope === scope);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const filtered = Object.values(current).some(Boolean);
  if (!filtered && views.length === 0) return null;
  const close = () => { setNaming(false); setName(""); setError(""); };
  function save(e: React.FormEvent) {
    e.preventDefault();
    const next = addView(readViews(), { id: newId().slice(0, 12), scope, name, filters: current });
    if (typeof next === "string") setError(next);
    else if (!writeViews(next)) setError("This browser would not store the view.");
    else close();
  }
  return (
    <div role="group" aria-label="Saved views" data-no-print className={cn("flex flex-wrap items-center gap-2", className)}>
      {views.map((v) => {
        const on = sameFilters(v.filters, current);
        return (
          <span key={v.id} className={cn("inline-flex items-center rounded-full ring-1 ring-border", on ? "bg-selected text-background" : "bg-card")}>
            <button type="button" aria-pressed={on} onClick={() => onApply(v.filters)} className="min-h-11 cursor-pointer rounded-full pr-1 pl-3.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">{v.name}</button>
            <button type="button" aria-label={`Remove saved view ${v.name}`} onClick={() => writeViews(readViews().filter((x) => x.id !== v.id))} className="grid size-11 cursor-pointer place-items-center rounded-full opacity-70 outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="size-3.5" aria-hidden /></button>
          </span>
        );
      })}
      {filtered && !views.some((v) => sameFilters(v.filters, current)) && <button type="button" onClick={() => setNaming(true)} className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-primary"><Bookmark className="size-4" aria-hidden />Save view</button>}
      <Modal open={naming} onClose={close} title="Save this view">
        <form onSubmit={save} className="space-y-3">
          <Field label="View name" htmlFor={`view-${scope}`} hint="Search text is not saved."><input id={`view-${scope}`} className={fieldClass} maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Unpaid over 100" /></Field>
          {error && <p role="alert" className="text-sm text-bad">{error}</p>}
          <div className="flex justify-end gap-2"><Button type="button" onClick={close}>Cancel</Button><Button type="submit" variant="primary">Save</Button></div>
        </form>
      </Modal>
    </div>
  );
}
