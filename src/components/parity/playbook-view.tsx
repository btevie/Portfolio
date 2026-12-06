"use client";
import { useState } from "react";
import { Button, fieldClass } from "@/components/ui";
import { copySensitive } from "@/lib/clipboard";
import { PLAY_TONES, playbook, type PlayContext, type PlayTone } from "@/lib/parity/playbooks";

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState("");
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button size="sm" className="min-h-11" onClick={async () => { try { await copySensitive(text); setStatus("Copied. Nothing was sent."); } catch { setStatus("Could not copy. Select the text instead."); } }}>{label}</Button>
      <span role="status" className="text-xs text-muted-foreground">{status}</span>
    </span>
  );
}

/** Letter, call script and cancellation checklist for one problem, in the tone you pick. Nothing is sent. */
export function PlaybookView({ context }: { context: PlayContext }) {
  const [tone, setTone] = useState<PlayTone>("forensic");
  const p = playbook(context, tone);
  const letter = `Subject: ${p.subject}\n\n${p.letter}`;
  return (
    <div className="space-y-3 text-sm">
      <div role="group" aria-label="Tone" className="flex flex-wrap gap-2">
        {PLAY_TONES.map((t) => <Button key={t.id} size="sm" className="min-h-11" variant={tone === t.id ? "primary" : "secondary"} aria-pressed={tone === t.id} onClick={() => setTone(t.id)}>{t.label}</Button>)}
      </div>
      <textarea readOnly aria-label="Letter" rows={8} value={letter} className={`${fieldClass} h-auto resize-y py-2 text-xs leading-relaxed`} />
      <CopyButton key={`l-${tone}`} text={letter} label="Copy letter" />
      <h4 className="eyebrow">Call or chat script</h4>
      <ol className="list-decimal space-y-1 pl-5">{p.script.map((s) => <li key={s}>{s}</li>)}</ol>
      <CopyButton key={`s-${tone}`} text={p.script.join("\n")} label="Copy script" />
      <h4 className="eyebrow">If you cancel instead</h4>
      <ul className="space-y-1">{p.cancellation.map((s) => <li key={s}><label className="flex min-h-9 items-start gap-2"><input type="checkbox" className="mt-1" /><span>{s}</span></label></li>)}</ul>
      <CopyButton text={p.cancellation.map((s) => `[ ] ${s}`).join("\n")} label="Copy checklist" />
    </div>
  );
}
