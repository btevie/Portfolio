"use client";

import { useEffect, useState } from "react";
import { ChevronDown, FileSearch } from "lucide-react";
import { fieldClass } from "@/components/ui";
import { Button } from "@/components/ui/button";
import type { Invoice } from "@/lib/types";
import { useAudited } from "@/lib/data/hooks";
import { actions } from "@/lib/data/store";
import { D, isValidDecimal } from "@/lib/audit/money";
import { sha256Hex } from "@/lib/state-ledger";
import { currencyDigits } from "@/lib/engine/minor";
import { AiBlocked, assertAiAllowed, cleanAiText, loopbackOllamaUrl } from "@/lib/extraction/ai-guard";
import { safeJsonParse } from "@/lib/safe-json";
import { CLOUD_REFUSAL, NOT_INSTALLED, isInstalled, readTags, runsRemotely } from "@/lib/extraction/model-name";
import { setMedicalEgressLock } from "@/lib/security-firewall";

interface AiFinding {
  code?: string;
  overcharge?: number | string;
  reason: string;
  action?: string;
}

const SYS_PROMPT =
  "You are Overbill Audit AI. Inspect the JSON invoice lines for sneaky optional add-ons, vague surcharges, expired promo discounts, duplicate/overlapping coverage, Dutch 9% vs 21% BTW errors, EU B2B reverse-charge issues, healthcare tariff unbundling, or arithmetic errors. Frame everything cautiously as a possible overcharge to verify. Return strict JSON: {\"findings\": [{\"code\": \"...\", \"overcharge\": 0, \"reason\": \"...\", \"action\": \"...\"}], \"clean\": boolean}.";

export function AiSecondOpinionCard({ invoice }: { invoice: Invoice }) {
  const [endpoint, setEndpoint] = useState("http://localhost:11434/v1/chat/completions");
  const [model, setModel] = useState("qwen2.5:7b");
  const [apiKey, setApiKey] = useState("");
  useEffect(() => { setMedicalEgressLock(invoice.medical === true); return () => setMedicalEgressLock(false); }, [invoice.medical]); // the egress firewall refuses all model traffic while a medical bill is open
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ findings: AiFinding[]; about: string } | null>(null);

  const [preview, setPreview] = useState(false);
  const { state, audits } = useAudited();
  const comparison = audits[invoice.id]?.comparison;
  const caseId = (f: AiFinding) => `${invoice.id}:ai:${sha256Hex(f.reason).slice(0, 12)}`;
  const track = (f: AiFinding) => {
    const claimed = D(f.overcharge !== undefined && isValidDecimal(String(f.overcharge)) ? String(f.overcharge) : "0").toDecimalPlaces(currencyDigits(invoice.currency));
    actions.addRecovery({
      vendorId: invoice.vendorId, vendorName: invoice.vendorName, invoiceId: invoice.id, findingId: caseId(f), currency: invoice.currency,
      title: `${f.code || "AI observation"} on invoice ${invoice.number}`,
      amount: claimed.gt(0) && claimed.lte(D(invoice.total)) ? claimed.toFixed(currencyDigits(invoice.currency)) : "0.00", // a model's figure is never allowed past the bill
      notes: `Suggested by a local AI model and not verified. ${f.reason}${f.action ? ` Suggested check: ${f.action}` : ""}`,
    });
  };
  const payload = {
    invoice_id: invoice.number,
    vendor: invoice.vendorName,
    currency: invoice.currency,
    subtotal: invoice.subtotal,
    tax: invoice.taxAmount,
    total: invoice.total,
    discounts: invoice.discounts,
    isCredit: invoice.isCredit === true,
    comparison: comparison?.baseline ? { label: comparison.baselineLabel, baseline: comparison.baseline, current: comparison.current, pctDiff: comparison.pctDiff } : null,
    contractRates: state.contractRates.filter((r) => r.vendorId === invoice.vendorId && r.currency === invoice.currency).map((r) => ({ match: r.match, unitPrice: r.unitPrice, unit: r.unit, validFrom: r.validFrom, validTo: r.validTo })),
    lines: invoice.lineItems.map((l) => ({
      desc: l.description,
      qty: l.quantity,
      unit: l.unitPrice,
      amount: l.total,
      taxRate: l.taxRate ?? invoice.taxRate,
    })),
  };
  // An answer belongs to the figures that were sent: once the bill changes, it is no longer shown or tracked.
  const about = JSON.stringify(payload);
  const findings = answer?.about === about ? answer.findings : null;
  // Only Ollama on this computer is accepted: any other host, port or scheme is refused, so a bill can never be sent elsewhere.
  const target = loopbackOllamaUrl(endpoint);
  const host = target?.host ?? "";
  const endpointError = endpoint.trim() && !target ? "Only Ollama on this computer is allowed: http://localhost:11434 or http://127.0.0.1:11434." : null;

  async function runAiReview() {
    try { assertAiAllowed({ medical: invoice.medical }); } catch (e) { setError(e instanceof AiBlocked ? e.message : "Blocked."); return; } // enforced here as well as in the UI
    if (!target) { setError(endpointError ?? "Enter the address of Ollama on this computer."); return; }
    setPreview(false);
    setLoading(true);
    setError(null);
    setAnswer(null);
    try {
      const chosen = model.trim() || "qwen2.5:7b";
      // Checked before any bill text is sent. If the list cannot be read, nothing is sent.
      const installed = await fetch(`${target.origin}/api/tags`, { redirect: "error", credentials: "omit", referrerPolicy: "no-referrer" });
      const tags = await readTags(installed);
      if (runsRemotely(chosen, tags)) { setError(CLOUD_REFUSAL); return; }
      if (!isInstalled(chosen, tags)) { setError(NOT_INSTALLED); return; }

      const res = await fetch(target.href, {
        method: "POST",
        redirect: "error",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {}),
        },
        body: JSON.stringify({
          model: chosen,
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SYS_PROMPT },
            { role: "user", content: JSON.stringify(payload) },
          ],
        }),
      });

      if (!res.ok) throw new Error(`Endpoint returned HTTP ${res.status}`);
      const data = await res.json();
      const raw = data?.choices?.[0]?.message?.content;
      if (typeof raw !== "string") throw new Error("The endpoint did not return a message");
      const parsed: unknown = safeJsonParse(raw);
      // An answer that is not the expected shape is an error, never "no anomalies". Each finding must be an object with a text reason.
      const obj = parsed && typeof parsed === "object" ? (parsed as { findings?: unknown; clean?: unknown }) : undefined;
      const list = obj?.findings;
      if (!Array.isArray(list) || typeof obj?.clean !== "boolean") throw new Error("The model's answer was not in the expected format");
      if (list.length === 0 && obj.clean === false) throw new Error("The model did not give a clear answer (no findings, but it did not say the invoice is clean)");
      const clean: AiFinding[] = list.filter((f): f is Record<string, unknown> => f !== null && typeof f === "object" && typeof (f as { reason?: unknown }).reason === "string")
        .map((f) => ({ code: typeof f.code === "string" ? cleanAiText(f.code, 60) : undefined, overcharge: typeof f.overcharge === "number" || typeof f.overcharge === "string" ? cleanAiText(String(f.overcharge), 30) : undefined, reason: cleanAiText(f.reason as string, 500), action: typeof f.action === "string" ? cleanAiText(f.action, 300) : undefined }));
      if (clean.length < list.length) throw new Error("Some of the model's findings were not in the expected format");
      setAnswer({ findings: clean, about });
    } catch (e) {
      setError(
        e instanceof Error
          ? `${e.message}. Check that your AI service is running and that the address and key above are right. This is optional: your bill was already checked without it.`
          : "Could not reach the AI service. This is optional: your bill was already checked without it."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <details className="group mt-6 rounded-xl border border-line bg-card shadow-xs">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4">
        <div>
          <p className="text-sm font-semibold">Optional: ask an AI for a second opinion</p>
        </div>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-4 border-t border-line px-5 py-4">
        <p className="text-xs text-muted-foreground">
          Overbill’s checks above already ran on your device without AI, so you can ignore this box. It is only for people who run Ollama on this computer and want it to look at unusual wording. The line items of this bill go to that local address and nowhere else.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-medium">
            Endpoint URL
            <input
              type="url"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              className={`mt-1 ${fieldClass}`}
            />
          </label>
          <label className="text-xs font-medium">
            Model name
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="qwen2.5:7b"
              className={`mt-1 ${fieldClass}`}
            />
          </label>
          <label className="text-xs font-medium">
            API key (not needed for Ollama)
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="sk-... (never saved)"
              className={`mt-1 ${fieldClass}`}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" size="sm" onClick={() => setPreview((p) => !p)} disabled={loading || !host}>
            <FileSearch className="mr-1.5 size-3.5" aria-hidden />
            {loading ? "Analyzing invoice…" : "Review what will be sent"}
          </Button>
          {(error ?? endpointError) && <p role="alert" className="text-xs text-bad">{error ?? endpointError}</p>}
        </div>

        {preview && (
          <div className="space-y-2 rounded-xl border border-line bg-canvas p-4" data-testid="ai-payload-preview">
            <p className="text-xs font-medium">Nothing has been sent yet. Pressing Send will post this to <span className="num">{host}</span>:</p>
            <pre className="max-h-48 overflow-auto rounded-lg bg-card p-3 text-xs">{JSON.stringify(payload, null, 2)}</pre>
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={runAiReview}>Send to {host}</Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => setPreview(false)}>Cancel</Button>
            </div>
          </div>
        )}

        {findings !== null && (
          <div className="rounded-xl border border-line bg-canvas p-4">
            {findings.length === 0 ? (
              <p className="text-sm font-medium text-ok">AI review found no additional anomalies to verify.</p>
            ) : (
              <ul className="space-y-3">
                {findings.map((f, idx) => (
                  <li key={idx} className="rounded-lg border border-line bg-card p-3 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">{f.code || "AI Observation"}</span>
                      <span className="rounded-full border border-warn/30 bg-warn-bg px-2.5 py-0.5 text-xs font-medium text-warn">
                        Possible overcharge to verify
                      </span>
                    </div>
                    <p className="mt-1 text-muted-foreground">{f.reason}</p>
                    {f.action && <p className="mt-1.5 text-xs font-medium">Suggested check: {f.action}</p>}
                    <Button type="button" variant="secondary" size="sm" className="mt-2" disabled={state.recovery.some((r) => r.findingId === caseId(f))} onClick={() => track(f)}>{state.recovery.some((r) => r.findingId === caseId(f)) ? "Tracked" : "Track in Recovery"}</Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
