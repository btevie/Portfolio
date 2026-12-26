"use client";
import { useState } from "react";
import { copySensitive } from "@/lib/clipboard";
import { downloadBlob } from "@/lib/download";
import { TONES, toneLetter, type Tone } from "@/lib/dispute-tone";
import { useAudited } from "@/lib/data/hooks";
import { today } from "@/lib/data/selectors";
import { actions } from "@/lib/data/store";
import { suggestTone } from "@/lib/odds/letter-bandit";
import { Button } from "@/components/ui";
import type { RecoveryRecord } from "@/lib/types";

export function ToneExport({ r, sender }: { r: RecoveryRecord; sender: string }) {
  const { state, audits } = useAudited();
  const [picked, setTone] = useState<Tone | null>(null);
  const [msg, setMsg] = useState("");
  const inv = state.invoices.find((i) => i.id === r.invoiceId);
  const hint = suggestTone(state.recovery, r, (id) => state.vendors.find((v) => v.id === id)?.category ?? "Other", today());
  const tone = picked ?? r.letterTone ?? hint?.tone ?? "polite";
  const label = (t: Tone) => TONES.find((x) => x.id === t)!.label;
  const text = () => toneLetter(tone, { ...r, invoiceNumber: inv?.number }, (r.invoiceId ? audits[r.invoiceId]?.findings ?? [] : []).filter((f) => f.id === r.findingId), sender);
  return (
    <section aria-label="Letter and evidence" className="space-y-2 rounded-xl border border-line bg-card p-3 text-sm">
      <p className="font-semibold">Letter &amp; evidence</p>
      <div role="group" aria-label="Tone" className="flex flex-wrap gap-1">{TONES.map((t) => <Button key={t.id} size="sm" variant={tone === t.id ? "primary" : "secondary"} aria-pressed={tone === t.id} onClick={() => { setTone(t.id); setMsg(""); }}>{t.label}</Button>)}</div>
      {hint && <p className="text-xs text-muted-foreground">Suggested: <strong>{label(hint.tone)}</strong>. {hint.arm.tried ? `It got money back in ${hint.arm.won} of ${hint.arm.tried} finished case${hint.arm.tried === 1 ? "" : "s"}` : "Not tried yet, so worth a test"}{hint.sameKind ? " with this kind of vendor" : ""}. Based on {hint.finished} of your own results, which is a small sample.</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={async () => { try { await copySensitive(text()); actions.setLetterTone(r.id, tone); setMsg("Copied. Nothing was sent."); } catch { setMsg("Could not copy."); } }}>Copy</Button>
        <Button size="sm" onClick={() => { downloadBlob(text(), `dispute-${tone}.txt`, "text/plain"); actions.setLetterTone(r.id, tone); }}>Download</Button>
      </div>
      <p role="status" className="min-h-4 text-xs text-muted-foreground">{msg}</p>
    </section>
  );
}
