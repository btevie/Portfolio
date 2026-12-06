"use client";
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { focusEvidence, onEvidenceFocus, type Focus } from "@/lib/insights/evidence-focus";
import { onSessionFile, sessionFile } from "@/lib/insights/session-files";
import { cropSnippet, locateInFile } from "@/lib/insights/read-doc";
import { storedBoxes } from "@/lib/insights/boxes";
import type { Invoice } from "@/lib/types";

/** A cut-out of the imported document for the hovered or selected line, while the file is still in this tab's memory. */
export function EvidencePeek({ inv }: { inv: Invoice }) {
  const [focus, setFocus] = useState<Focus | null>(null);
  const [shown, setShown] = useState<{ key: string; file: File; items: { id: string; label: string; src: string }[] } | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => onEvidenceFocus(setFocus), []);
  useEffect(() => onSessionFile(() => setTick((n) => n + 1)), []);
  useEffect(() => () => focusEvidence(inv.id, [], "select"), [inv.id]);
  const file = sessionFile(inv.id);
  const key = focus && focus.invoiceId === inv.id && file ? focus.lineIds.join() : "";
  useEffect(() => {
    if (!key || !file) return;
    let live = true;
    void (async () => {
      const ids = key.split(",");
      let boxes = storedBoxes(inv);
      if (ids.some((id) => !boxes[id])) boxes = { ...(await locateInFile(file, inv)), ...boxes };
      const items = [];
      for (const id of ids.slice(0, 3)) {
        const src = boxes[id] ? await cropSnippet(file, boxes[id]) : null;
        if (src) items.push({ id, label: inv.lineItems.find((l) => l.id === id)?.description ?? "", src });
      }
      if (live) setShown({ key, file, items });
    })().catch(() => {});
    return () => { live = false; };
  }, [key, file, inv]);
  if (!key || shown?.key !== key || shown.file !== file || !shown.items.length) return null;
  return (
    <aside aria-label="On your document" data-testid="evidence-peek" className="fixed inset-x-3 bottom-20 z-30 max-h-[40vh] overflow-auto rounded-xl border bg-popover p-3 shadow-lg sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-[28rem]">
      <div className="mb-1 flex items-center justify-between gap-2"><p className="text-xs font-semibold">On your document</p>
        {focus?.pinned && <button type="button" aria-label="Close document preview" onClick={() => focusEvidence(inv.id, [], "select")} className="grid size-9 cursor-pointer place-items-center rounded-md hover:bg-muted"><X className="size-4" aria-hidden /></button>}</div>
      {shown.items.map((i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={i.id} src={i.src} alt={`Document excerpt for ${i.label}`} className="mt-1 w-full rounded border bg-white" />
      ))}
    </aside>
  );
}
