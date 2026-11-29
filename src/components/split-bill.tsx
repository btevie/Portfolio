"use client";

import { useMemo, useState } from "react";
import { Check, ClipboardCopy, MessageCircle, Users } from "lucide-react";
import { Button, Modal } from "@/components/ui";
import { splitEvenly, splitMessage, whatsappLink } from "@/lib/split";
import type { Invoice } from "@/lib/types";

const MAX_PEOPLE = 12;

/** Split a bill between people and share a clean breakdown. Nothing is sent by Overbill: the text goes to your own WhatsApp or Tikkie. */
export function SplitBill({ inv, checked }: { inv: Invoice; checked: boolean }) {
  const [open, setOpen] = useState(false);
  const [names, setNames] = useState("Me, Partner");
  const [copiedText, setCopiedText] = useState<string | null>(null); // the exact breakdown that was copied
  const [copyFailed, setCopyFailed] = useState(false);
  const list = useMemo(() => names.split(",").map((n) => n.trim()).filter(Boolean), [names]);
  const tooMany = list.length > MAX_PEOPLE; // never drop names silently: ask for fewer instead
  const shares = useMemo(() => (tooMany || list.length === 0 ? [] : splitEvenly(inv.total, list)), [inv.total, list, tooMany]);
  const text = shares.length ? splitMessage(inv, shares, { checked, mine: list.length === 2 ? list[1] : undefined }) : "";
  const copied = copiedText === text; // an older copy never marks a newer breakdown as copied
  async function copy() {
    setCopyFailed(false);
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(text);
      setCopiedText(text);
    } catch { setCopyFailed(true); }
  }
  return (
    <>
      <Button onClick={() => setOpen(true)}><Users className="size-4" aria-hidden />Split</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Split this bill" wide>
        <label htmlFor="split-names" className="mb-1 block text-sm font-medium">Who is sharing it? (separate names with commas)</label>
        <input id="split-names" value={names} onChange={(e) => { setNames(e.target.value); setCopyFailed(false); }} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" />
        {shares.length === 0 ? <p role="alert" className="mt-2 text-sm text-bad">{tooMany ? `Up to ${MAX_PEOPLE} people at a time. Remove ${list.length - MAX_PEOPLE}.` : "Add at least one name."}</p> : (
          <>
            <textarea readOnly aria-label="Breakdown to share" value={text} rows={10} className="mt-3 w-full rounded-md border border-input bg-background p-3 font-mono text-sm" />
            <p className="mt-1 text-xs text-muted-foreground">{checked ? "This bill has no open issues, so the message says it was checked." : "This bill still has open issues, so the message says it is not yet checked."} Equal shares; leftover cents go to the first names.</p>
            {copyFailed && <p role="alert" className="mt-2 text-sm text-bad">Couldn&apos;t reach the clipboard. Select the text in the breakdown box above and copy it yourself.</p>}
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <Button onClick={() => void copy()}>{copied ? <Check className="size-4" aria-hidden /> : <ClipboardCopy className="size-4" aria-hidden />}{copied ? "Copied" : "Copy (for Tikkie)"}</Button>
              <a href={whatsappLink(text)} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground"><MessageCircle className="size-4" aria-hidden />WhatsApp</a>
            </div>
          </>
        )}
      </Modal>
    </>
  );
}
