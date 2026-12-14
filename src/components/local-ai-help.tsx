"use client";
import { useState, useSyncExternalStore } from "react";
import { CheckCircle2, Copy, MonitorSmartphone } from "lucide-react";
import { localAiModel, localAiStatus, setLocalAiModel } from "@/lib/extraction/local-ai";
import { Button, fieldClass } from "@/components/ui";

const noop = () => () => {};
const onPhone = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

/** What already works without any AI. Kept short and in plain words. */
export const WITHOUT_AI = [
  "CSV files and pasted text",
  "PDFs whose text you can select",
  "Photos and scans, read on your device (you confirm the figures first)",
  "Every check on every bill: totals, tax, duplicates, price changes, fees",
];

function CopyLine({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState<"ok" | "fail" | null>(null);
  return (
    <span className="mt-1.5 flex items-stretch gap-2">
      <code className="min-w-0 flex-1 truncate rounded-lg bg-muted px-3 py-2.5 text-sm">{text}</code>
      <Button size="sm" className="min-h-11 shrink-0" aria-label={`Copy: ${label}`} onClick={async () => { try { await navigator.clipboard.writeText(text); setDone("ok"); } catch { setDone("fail"); } }}>
        <Copy className="size-4" aria-hidden />{done === "ok" ? "Copied" : done === "fail" ? "Select it" : "Copy"}
      </Button>
    </span>
  );
}

/**
 * Explains the optional AI helper to someone who has never heard of it: first that they do not need it, then, for those
 * who want it, three plain steps and a button that checks whether it is ready.
 */
export function LocalAiHelp() {
  const phone = useSyncExternalStore(noop, onPhone, () => false);
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const stored = useSyncExternalStore(noop, localAiModel, () => "");
  const [typed, setModel] = useState<string | null>(null);

  async function test() {
    setBusy(true);
    const r = await localAiStatus();
    setCheck({ ok: r.ok, text: r.ok ? `Ready. ${r.message}` : `Not ready. ${r.message}` });
    setBusy(false);
  }

  return (
    <div className="space-y-3 border-t border-line py-4 text-sm" data-testid="local-ai-help">
      <div className="rounded-xl bg-ok-bg px-4 py-3 text-ok ring-1 ring-ok-line">
        <p className="flex items-center gap-2 font-semibold"><CheckCircle2 className="size-4 shrink-0" aria-hidden />You don’t need this</p>
        <p className="mt-1 text-foreground/80">Overbill already works without any AI or extra software. It reads:</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-foreground/80">{WITHOUT_AI.map((t) => <li key={t}>{t}</li>)}</ul>
        <p className="mt-2 text-foreground/80">The AI helper only gives a second try at a messy bill that the normal reader could not understand. If one still fails, paste its text or upload a CSV instead.</p>
      </div>

      {phone && <p className="flex items-start gap-2 rounded-xl bg-muted px-4 py-3 text-muted-foreground"><MonitorSmartphone className="mt-0.5 size-4 shrink-0" aria-hidden />The AI helper only works on a computer. On a phone you can skip this completely; everything else works the same.</p>}

      <details className="rounded-xl ring-1 ring-line">
        <summary className="min-h-11 cursor-pointer list-none px-4 py-3 font-medium">I’d still like to try it: what is it, and how do I set it up?</summary>
        <div className="space-y-4 px-4 pb-4 text-muted-foreground">
          <p>The helper is a free program called <strong className="text-foreground">Ollama</strong>. It runs an AI model on your own computer, so your bills are not sent to anyone online. It needs a computer (not a phone), about 2 GB of space for the download, and a few minutes. Medical documents are never given to it.</p>
          <ol className="space-y-4">
            <li><strong className="text-foreground">1. Install Ollama.</strong> Download it from <a className="font-medium text-primary underline underline-offset-2" href="https://ollama.com/download" target="_blank" rel="noreferrer noopener">ollama.com/download</a> and open it once.</li>
            <li><strong className="text-foreground">2. Download the AI model.</strong> Open Terminal (Mac) or Command Prompt (Windows), paste this and press Enter. It takes a few minutes the first time.<CopyLine text="ollama pull llama3.2" label="download the AI model" /></li>
            <li><strong className="text-foreground">3. Switch it on above, and check.</strong> Turn on the switch, keep Ollama running, and press the button below.</li>
          </ol>
          <label className="block">Model name (only if you use a different one)
            <input className={`${fieldClass} mt-1.5`} value={typed ?? stored} maxLength={80} placeholder="llama3.2" onChange={(e) => { setModel(e.target.value); setLocalAiModel(e.target.value); setCheck(null); }} />
          </label>
          <p>Ollama is always contacted at localhost:11434, so bills cannot be redirected elsewhere.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button className="min-h-11" onClick={test} disabled={busy}>{busy ? "Checking…" : "Check that it's ready"}</Button>
            {check && <span role="status" className={check.ok ? "font-medium text-ok" : "text-muted-foreground"}>{check.text}</span>}
          </div>
        </div>
      </details>
    </div>
  );
}
