"use client";
import { todayISO } from "@/lib/calendar-date";
import { useMemo, useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { actions } from "@/lib/data/store";
import { fixLine, mergeLines, previewLines, splitLine, type LinePatch } from "@/lib/pro/line-edit";
import type { Invoice } from "@/lib/types";
import { Button, Disclosure, fieldClass } from "@/components/ui";

const today = () => todayISO();

/** Split a merged row, combine rows, or correct a misread field, with the effect on the bill's totals shown before it is saved. */
export function LineEditor({ inv }: { inv: Invoice }) {
  const [sel, setSel] = useState<string[]>([]);
  const [splitId, setSplitId] = useState<string | null>(null);
  const [parts, setParts] = useState([{ description: "", total: "" }, { description: "", total: "" }]);
  const [fixId, setFixId] = useState<string | null>(null);
  const [patch, setPatch] = useState<LinePatch>({});
  const [msg, setMsg] = useState("");
  const m = (v: string) => formatMoney(v, inv.currency);

  // What the bill would look like after the pending change, using the same functions that will save it.
  const pending = useMemo(() => {
    if (splitId) { const r = splitLine(inv, splitId, parts.map((p) => ({ description: p.description, ...(p.total.trim() ? { total: p.total } : {}) })), today(), undefined, { lastTakesRest: !parts[parts.length - 1].total.trim() }); return r; }
    if (fixId && Object.keys(patch).length) return fixLine(inv, fixId, patch, today());
    if (sel.length > 1) return mergeLines(inv, sel, today());
    return null;
  }, [inv, splitId, parts, fixId, patch, sel]);
  const now = useMemo(() => previewLines(inv), [inv]);
  const next = useMemo(() => (pending?.ok ? previewLines(pending.invoice) : null), [pending]);
  const shown = next ?? now;
  const gap = (v: string) => (Number(v) === 0 ? "matches" : `${Number(v) > 0 ? "+" : ""}${v}`);

  function commit(kind: "split" | "merge" | "fix") {
    const err = kind === "split" && splitId ? actions.editLines(inv.id, { kind, lineId: splitId, parts: parts.map((p) => ({ description: p.description, ...(p.total.trim() ? { total: p.total } : {}) })), lastTakesRest: !parts[parts.length - 1].total.trim() })
      : kind === "merge" ? actions.editLines(inv.id, { kind, ids: sel }) : fixId ? actions.editLines(inv.id, { kind: "fix", lineId: fixId, patch }) : "Nothing to change.";
    setMsg(err ?? "Saved. Undo it from the toast or the change log.");
    if (!err) { setSel([]); setSplitId(null); setFixId(null); setPatch({}); setParts([{ description: "", total: "" }, { description: "", total: "" }]); }
  }
  if (!inv.lineItems.length) return null;
  return (
    <Disclosure className="mb-4" title="Split, combine or fix lines" subtitle="Correct a misread row and see what it does to the totals">
      <div className="space-y-3 text-sm">
        <ul className="divide-y divide-border/60">
          {inv.lineItems.map((l) => (
            <li key={l.id} className="py-2">
              <div className="flex items-start gap-2">
                <input type="checkbox" className="mt-1 size-4" aria-label={`Select ${l.description} to combine`} checked={sel.includes(l.id)} onChange={(e) => setSel(e.target.checked ? [...sel, l.id] : sel.filter((x) => x !== l.id))} />
                <div className="min-w-0 flex-1"><p className="break-words">{l.description}</p><p className="num text-xs text-muted-foreground">{l.quantity} × {l.unitPrice} = {m(l.total)}{l.kind === "fee" ? " · fee" : ""}{l.taxRate ? ` · ${l.taxRate}%` : ""}</p></div>
                <div className="flex shrink-0 gap-1"><Button size="sm" onClick={() => { setSplitId(splitId === l.id ? null : l.id); setFixId(null); setSel([]); }}>Split</Button><Button size="sm" onClick={() => { setFixId(fixId === l.id ? null : l.id); setPatch({}); setSplitId(null); setSel([]); }}>Fix</Button></div>
              </div>
              {splitId === l.id && <div className="mt-2 space-y-2 rounded-xl bg-muted/50 p-3">
                {parts.map((p, i) => <div key={i} className="flex gap-2"><input aria-label={`Part ${i + 1} description`} className={`${fieldClass} h-10`} placeholder="Description" value={p.description} maxLength={300} onChange={(e) => setParts(parts.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} /><input aria-label={`Part ${i + 1} total`} className={`${fieldClass} num h-10 w-32`} inputMode="decimal" placeholder={i === parts.length - 1 ? "the rest" : "Total"} value={p.total} onChange={(e) => setParts(parts.map((x, j) => (j === i ? { ...x, total: e.target.value } : x)))} /></div>)}
                <div className="flex gap-2"><Button size="sm" onClick={() => setParts([...parts, { description: "", total: "" }])}>Add a part</Button>{parts.length > 2 && <Button size="sm" onClick={() => setParts(parts.slice(0, -1))}>Remove a part</Button>}</div>
                <p className="text-xs text-muted-foreground">Leave the last total empty and it takes whatever is left of {m(l.total)}.</p>
              </div>}
              {fixId === l.id && <div className="mt-2 grid gap-2 rounded-xl bg-muted/50 p-3 sm:grid-cols-3">
                <label className="text-xs sm:col-span-3">Description<input className={`${fieldClass} mt-1 h-10`} defaultValue={l.description} maxLength={300} onChange={(e) => setPatch((p) => ({ ...p, description: e.target.value }))} /></label>
                <label className="text-xs">Quantity<input className={`${fieldClass} num mt-1 h-10`} inputMode="decimal" defaultValue={l.quantity} onChange={(e) => setPatch((p) => ({ ...p, quantity: e.target.value }))} /></label>
                <label className="text-xs">Unit price<input className={`${fieldClass} num mt-1 h-10`} inputMode="decimal" defaultValue={l.unitPrice} onChange={(e) => setPatch((p) => ({ ...p, unitPrice: e.target.value }))} /></label>
                <label className="text-xs">Line total<input className={`${fieldClass} num mt-1 h-10`} inputMode="decimal" defaultValue={l.total} onChange={(e) => setPatch((p) => ({ ...p, total: e.target.value }))} /></label>
                <label className="text-xs">Tax rate %<input className={`${fieldClass} num mt-1 h-10`} inputMode="decimal" defaultValue={l.taxRate ?? ""} onChange={(e) => setPatch((p) => ({ ...p, taxRate: e.target.value }))} /></label>
                <label className="text-xs">Counts as<select className={`${fieldClass} mt-1 h-10`} defaultValue={l.kind} onChange={(e) => setPatch((p) => ({ ...p, kind: e.target.value as "item" | "fee" }))}><option value="item">An item</option><option value="fee">A fee</option></select></label>
                <p className="text-xs text-muted-foreground sm:col-span-3">Change the quantity or price and the line total follows. Type a total yourself to keep it exactly as printed.</p>
              </div>}
            </li>
          ))}
        </ul>
        {sel.length > 1 && <Button size="sm" onClick={() => commit("merge")} disabled={!pending?.ok}>Combine {sel.length} lines into one</Button>}
        <div role="status" className="rounded-xl border border-border/60 p-3 text-xs"><p className="font-medium">{next ? "After this change" : "As it stands"}</p>
          <dl className="num mt-1 grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5"><dt>Lines add up to</dt><dd>{m(shown.itemSum)}</dd><dt>Stated subtotal against the lines</dt><dd>{gap(shown.subtotalGap)}</dd><dt>Stated tax against the rates</dt><dd>{gap(shown.taxGap)}</dd><dt>Stated total against everything</dt><dd>{gap(shown.totalGap)}</dd></dl>
          {pending && !pending.ok && <p role="alert" className="mt-2 text-bad">{pending.error}</p>}
          {shown.proof?.steps.length ? <ul className="mt-2 list-disc pl-4 text-muted-foreground">{shown.proof.steps.map((s) => <li key={s.key}>{s.label}: {s.amount}</li>)}</ul> : null}
        </div>
        <div className="flex flex-wrap gap-2">{splitId && <Button variant="primary" size="sm" disabled={!pending?.ok} onClick={() => commit("split")}>Save the split</Button>}{fixId && <Button variant="primary" size="sm" disabled={!pending?.ok || !Object.keys(patch).length} onClick={() => commit("fix")}>Save the correction</Button>}</div>
        {msg && <p role="status" className="text-xs">{msg}</p>}
      </div>
    </Disclosure>
  );
}
