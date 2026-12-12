import { isMedicalText } from "./medical-text";
import { applyDescriptions, proposalIsGrounded, type RuleProposal } from "./ai/enrich";
import { scanInjection } from "./ai-guard";
import { MAX_TEXT_CHARS, type ExtractedInvoice } from "./types";
import { useSyncExternalStore } from "react";

/**
 * Optional "local AI helper". OFF by default. The on-device reader always reads the figures. When switched on in Settings, the bill text and
 * line descriptions are sent to /api/ai-audit, only to reword descriptions and propose agreed rates (the person confirms those), which talks only to an Ollama model on the same computer (localhost:11434).
 * Medical documents are never sent (a GDPR/HIPAA review has not been done), and the server refuses any non-local request.
 */
const KEY = "overbill:local-ai";
const listeners = new Set<() => void>();

export { isMedicalText };
/** "localhost" only means this computer when the page itself is opened on it. A hosted copy would send the bill to that server. */
const onLoopback = () => typeof location !== "undefined" && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
export const isLocalAiOn = (): boolean => { try { return onLoopback() && localStorage.getItem(KEY) === "1"; } catch { return false; } };
export function setLocalAi(on: boolean) { try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* storage blocked: stays off */ } listeners.forEach((l) => l()); }
export const useLocalAi = (): boolean => useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, isLocalAiOn, () => false);

const MODEL_KEY = "overbill:local-ai-model";
/** Only the model name is configurable. The address stays fixed to this computer, so a setting can never send bills elsewhere. */
export const localAiModel = (): string => { try { return localStorage.getItem(MODEL_KEY) ?? ""; } catch { return ""; } };
export function setLocalAiModel(name: string) { try { localStorage.setItem(MODEL_KEY, name.trim()); } catch { /* storage blocked: default model */ } }

export async function localAiStatus(): Promise<{ ok: boolean; message: string }> {
  try {
    const r = await fetch(`/api/ai-audit?model=${encodeURIComponent(localAiModel())}`, { method: "GET", cache: "no-store" });
    const j = (await r.json()) as { ok?: boolean; message?: string };
    return { ok: Boolean(j.ok), message: j.message ?? "" };
  } catch { return { ok: false, message: "Couldn't reach the app's local AI helper." }; }
}

export class LocalAiSkipped extends Error {}

/**
 * Asks the local model to reword descriptions and propose agreed rates. Only text goes out, never a medical document, and what comes back is
 * checked again here: descriptions replace descriptions and nothing else, so no amount or total can change.
 */
export async function localAiEnrich(text: string, e: ExtractedInvoice): Promise<ExtractedInvoice> {
  if (!onLoopback() || isMedicalText(text) || e.medical || !e.lines.length) return e;
  // Abstain before anything is sent: a document that talks to a model is not handed to one.
  const probe = scanInjection(text, ...e.lines.map((l) => l.description));
  if (probe.flagged) return { ...e, notes: [...(e.notes ?? []), `The AI reader skipped this bill: it contains wording aimed at an AI (${probe.hits.join("; ")}). The figures were read on this device and are unchanged. Check them against the bill.`] };
  const r = await fetch("/api/ai-audit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: text.slice(0, MAX_TEXT_CHARS), descriptions: e.lines.map((l) => l.description), model: localAiModel() }) });
  if (!r.ok) return e;
  const j = (await r.json().catch(() => null)) as { descriptions?: { line: number; from: string; to: string }[]; proposals?: RuleProposal[]; abstained?: string } | null;
  if (!j) return e;
  if (j.abstained) return { ...e, notes: [...(e.notes ?? []), `${String(j.abstained).slice(0, 300)} The figures were read on this device and are unchanged.`] };
  // The answer is checked again here against this page's own text: a reworded line needs its original in the document, and a proposal needs a real quote.
  const { lines, changed, needsReview } = applyDescriptions(e.lines, { descriptions: (j.descriptions ?? []).map((d) => ({ i: d.line, text: d.to })) }, text);
  const sent = (j.proposals ?? []).filter((p) => p && (p.kind === "contract_rate" || p.kind === "renewal")).slice(0, 12);
  const proposals = sent.filter((p) => proposalIsGrounded(p, text));
  const unanchored = needsReview + sent.length - proposals.length;
  return {
    ...e, lines, // same lines in the same order: only the wording differs
    ...(proposals.length ? { ruleProposals: proposals } : {}),
    ...(unanchored || changed.length ? { notes: [
      ...(e.notes ?? []),
      ...(unanchored ? [`${unanchored} AI suggestion${unanchored === 1 ? " was" : "s were"} dropped because ${unanchored === 1 ? "it" : "they"} could not be matched to the bill's text.`] : []),
      ...(changed.length ? [`The local AI reworded ${changed.length} description${changed.length === 1 ? "" : "s"}. The amounts are unchanged. Originals: ${changed.map((c) => `"${c.from}"`).join(", ")}.`] : []),
    ] } : {}),
  };
}
