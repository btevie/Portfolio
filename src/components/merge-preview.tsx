"use client";
import { useEffect, useMemo, useState } from "react";
import { Button, Modal } from "@/components/ui";
import { actions, useAppState } from "@/lib/data/store";
import { diffStates, type Choice } from "@/lib/data/merge";
import { parseStoredState } from "@/lib/data/validate-state";

const SHOWN = 100;

/** Dry run of merging a workspace file into this one. Nothing changes until "Merge". */
export function MergePreview({ raw, onClose, onDone }: { raw: string | null; onClose: () => void; onDone: (ok: boolean, text: string) => void }) {
  const state = useAppState();
  const incoming = useMemo(() => (raw === null ? null : parseStoredState(raw)?.state ?? null), [raw]);
  const diff = useMemo(() => (incoming ? diffStates(state, incoming) : null), [state, incoming]);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  useEffect(() => { setChoices({}); }, [raw]); // a different file never inherits the last file's choices
  const close = () => { setChoices({}); onClose(); };
  const all = (c: Choice) => setChoices(Object.fromEntries((diff?.conflicts ?? []).map((x) => [x.key, c])));
  function merge() {
    if (raw === null) return;
    const r = actions.mergeBackup(raw, choices);
    onDone(r.ok, r.ok ? `Merged. ${r.added} added, ${r.replaced} replaced with the file's version.${r.skipped ? ` ${r.skipped} unreadable record(s) in the file were skipped.` : ""}` : r.error);
    close();
  }
  return (
    <Modal open={raw !== null && diff !== null} onClose={close} title="Merge this file into your data">
      {diff && <div className="max-h-[60vh] space-y-3 overflow-y-auto text-sm" data-testid="merge-preview">
        <p className="text-muted-foreground"><strong className="text-foreground">{diff.added.length}</strong> new, <strong className="text-foreground">{diff.conflicts.length}</strong> different, {diff.unchanged} identical, {diff.localOnly} only here. Nothing here is deleted; your profile and settings stay.</p>
        {diff.added.length > 0 && <details><summary className="cursor-pointer py-2 font-medium">New items</summary><ul className="list-disc pl-5">{diff.added.slice(0, SHOWN).map((a) => <li key={a.key} className="break-words">{a.label}</li>)}</ul>{diff.added.length > SHOWN && <p>and {diff.added.length - SHOWN} more.</p>}</details>}
        {diff.conflicts.length > 0 && <>
          <div className="flex flex-wrap items-center gap-2"><p className="mr-auto font-medium">Different here and in the file</p><Button size="sm" onClick={() => all("local")}>Keep all mine</Button><Button size="sm" onClick={() => all("incoming")}>Use all from file</Button></div>
          <ul className="divide-y divide-line">{diff.conflicts.slice(0, SHOWN).map((c) => (
            <li key={c.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 flex-1 break-words">{c.label}<span className="block text-xs text-muted-foreground">{c.fields.join(", ")}</span></span>
              <select aria-label={`Which version of ${c.label}`} value={choices[c.key] ?? "local"} onChange={(e) => setChoices((v) => ({ ...v, [c.key]: e.target.value as Choice }))} className="h-11 rounded-xl border bg-card px-2"><option value="local">Keep mine</option><option value="incoming">Use file</option></select>
            </li>))}
          </ul>
          {diff.conflicts.length > SHOWN && <p className="text-muted-foreground">{diff.conflicts.length - SHOWN} more are not listed; the buttons above apply to them too.</p>}
        </>}
      </div>}
      <div className="mt-5 flex justify-end gap-2"><Button onClick={close}>Cancel</Button><Button variant="primary" onClick={merge}>Merge</Button></div>
    </Modal>
  );
}
