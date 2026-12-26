"use client";
import { useState, useSyncExternalStore } from "react";
import { Copy, MonitorSmartphone } from "lucide-react";
import { localAiModel, localAiStatus, setLocalAiModel } from "@/lib/extraction/local-ai";
import { Button, fieldClass } from "@/components/ui";

const noop = () => () => {};
const onPhone = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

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
 * Explains the optional AI helper to someone who has never heard of it: three plain steps and a button that checks whether it is ready.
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
      {phone && <p className="flex items-start gap-2 rounded-xl bg-muted px-4 py-3 text-muted-foreground"><MonitorSmartphone className="mt-0.5 size-4 shrink-0" aria-hidden />Computer only. Everything else works on a phone.</p>}

      <details className="rounded-xl ring-1 ring-line">
        <summary className="min-h-11 cursor-pointer list-none px-4 py-3 font-medium">Set it up</summary>
        <div className="space-y-4 px-4 pb-4 text-muted-foreground">
          <p>The helper is a free program called <strong className="text-foreground">Ollama</strong>. It runs AI on your computer, so bills stay local. About 2 GB to download.</p>
          <ol className="space-y-4">
            <li><strong className="text-foreground">1. Install Ollama.</strong> Download it from <a className="font-medium text-primary underline underline-offset-2" href="https://ollama.com/download" target="_blank" rel="noreferrer noopener">ollama.com/download</a> and open it once.</li>
            <li><strong className="text-foreground">2. Download the AI model.</strong> Open Terminal (Mac) or Command Prompt (Windows), paste this and press Enter. The first run takes a few minutes.<CopyLine text="ollama pull llama3.2" label="download the AI model" /></li>
            <li><strong className="text-foreground">3. Switch it on above, and check.</strong> Turn on the switch, keep Ollama running, and press the button below.</li>
          </ol>
          <label className="block">Model name (only if you use a different one)
            <input className={`${fieldClass} mt-1.5`} value={typed ?? stored} maxLength={80} placeholder="llama3.2" onChange={(e) => { setModel(e.target.value); setLocalAiModel(e.target.value); setCheck(null); }} />
          </label>
          <p>Connects only to localhost:11434.</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button className="min-h-11" onClick={test} disabled={busy}>{busy ? "Checking…" : "Check that it's ready"}</Button>
            {check && <span role="status" className={check.ok ? "font-medium text-ok" : "text-muted-foreground"}>{check.text}</span>}
          </div>
        </div>
      </details>
    </div>
  );
}
