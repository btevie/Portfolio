"use client";
import { useId, useState } from "react";
import { useAppState, usePersistStatus, actions } from "@/lib/data/store";
import { categoryOptions, codingOf, MAX_TAGS, tagOptions, tagsOf } from "@/lib/ap/category";
import { suggestBucket } from "@/lib/ap/coding";
import { fmtDate } from "@/lib/format";
import { fieldClass } from "@/components/ui";
import type { Invoice } from "@/lib/types";

/** The bill's category or GL code: typed or picked, saved on this device, and used to teach the suggestion for this vendor's next bill. */
export function BillCoding({ inv }: { inv: Invoice }) {
  const state = useAppState();
  const persist = usePersistStatus();
  const listId = useId();
  const coding = codingOf(state, inv);
  const [draft, setDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const suggestion = suggestBucket(inv, state.invoices, state.ap?.coding, state.vendors);
  const value = draft ?? coding?.bucket ?? "";
  const commit = (next: string) => {
    setDraft(null);
    if (next.trim() === (coding?.bucket ?? "")) return;
    actions.setCoding(inv.id, next);
    setSaved(next.trim() ? `Saved as “${next.trim().slice(0, 60)}”.` : "Category removed.");
  };
  return (
    <div className="mt-4 border-t border-line pt-3">
      <label htmlFor={`${listId}-in`} className="text-xs font-medium text-muted-foreground">Category or GL code</label>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <input id={`${listId}-in`} list={listId} className={`${fieldClass} h-10 w-full max-w-xs`} maxLength={60} autoComplete="off" placeholder="For example 6200 Telecom" value={value}
          onChange={(e) => setDraft(e.target.value)} onBlur={() => draft !== null && commit(draft)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(value); } }} />
        <datalist id={listId}>{categoryOptions(state).map((o) => <option key={o} value={o} />)}</datalist>
        {!coding && !draft && <button type="button" className="min-h-10 cursor-pointer text-sm font-semibold text-primary hover:underline" onClick={() => commit(suggestion.bucket)} title={suggestion.basis}>Use “{suggestion.bucket}”</button>}
        {coding && <button type="button" className="min-h-10 cursor-pointer text-sm text-muted-foreground hover:underline" onClick={() => commit("")}>Remove</button>}
      </div>
      <p role="status" className="mt-1 min-h-4 text-xs text-muted-foreground">
        {persist.saveFailed ? <span className="text-bad">Not saved: this browser’s storage is full or blocked. Download a copy from the banner above.</span>
          : saved || (coding ? `${coding.by === "auto" ? "Suggested from vendor history" : "Set by you"} on ${fmtDate(coding.at)}.${coding.basis ? ` ${coding.basis}` : ""}` : "Not set. It appears in exports and can be filtered on the bills list.")}
      </p>
      <TagRow inv={inv} />
    </div>
  );
}

/** Where the figures were read from: the file name and the source line of each value. Shown only when this device kept them. */
export function BillOrigin({ inv }: { inv: Invoice }) {
  const o = inv.origin;
  if (!o) return null;
  return (
    <details className="mt-3 text-sm" data-testid="bill-origin">
      <summary className="min-h-9 cursor-pointer font-medium text-primary">Where this was read from{o.file ? `: ${o.file}` : ""}</summary>
      {o.snippets.length === 0
        ? <p className="mt-1 text-xs text-muted-foreground">The original text was not kept for this file. Open the original file to compare.</p>
        : <ul className="mt-1 space-y-1">{o.snippets.map((s, n) => <li key={n} className="flex flex-wrap gap-x-2 text-xs"><span className="w-28 shrink-0 text-muted-foreground">{s.field}</span><code className="min-w-0 break-words whitespace-pre-wrap">{s.text}</code></li>)}</ul>}
      <p className="mt-1 text-xs text-muted-foreground">Only these lines are kept, on this device, with the bill.</p>
    </details>
  );
}

function TagRow({ inv }: { inv: Invoice }) {
  const state = useAppState();
  const listId = useId();
  const [text, setText] = useState("");
  const tags = tagsOf(state, inv);
  const add = () => { if (text.trim()) actions.editTags([inv.id], [text]); setText(""); };
  return (
    <div className="mt-3">
      <p className="text-xs font-medium text-muted-foreground">Tags</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {tags.map((t) => <span key={t} className="inline-flex items-center gap-1 rounded-full bg-muted py-0.5 pr-1 pl-3 text-xs">{t}<button type="button" aria-label={`Remove tag ${t}`} onClick={() => actions.editTags([inv.id], [], [t])} className="grid size-7 cursor-pointer place-items-center rounded-full hover:bg-background">×</button></span>)}
        {tags.length < MAX_TAGS && <>
          <input aria-label="Add a tag" list={listId} className={`${fieldClass} h-9 w-36`} maxLength={30} autoComplete="off" placeholder="Add a tag" value={text} onChange={(e) => setText(e.target.value)} onBlur={add} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
          <datalist id={listId}>{tagOptions(state).map((o) => <option key={o} value={o} />)}</datalist></>}
      </div>
    </div>
  );
}
