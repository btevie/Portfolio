import { isMedicalText } from "./medical-text";
import { MAX_TEXT_CHARS, type ExtractedInvoice } from "./types";
import { useSyncExternalStore } from "react";

/**
 * Optional "local AI reader". OFF by default. When switched on in Settings, text that the normal on-device reader could
 * not make sense of is sent to /api/ai-audit, which talks only to an Ollama model on the same computer (localhost:11434).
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

export async function localAiExtract(text: string): Promise<ExtractedInvoice> {
  if (!onLoopback()) throw new LocalAiSkipped("The local AI reader only works when Overbill is opened on this computer.");
  if (isMedicalText(text)) throw new LocalAiSkipped("This looks like a medical document, so it was not sent to the AI reader. Paste the lines in the format “description | quantity | unit price | total” or use a CSV.");
  const r = await fetch("/api/ai-audit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: text.slice(0, MAX_TEXT_CHARS), fileType: "text", model: localAiModel() }) });
  const j = (await r.json().catch(() => ({}))) as ExtractedInvoice & { error?: string };
  if (!r.ok) throw new Error(j.error ?? "The local AI reader failed.");
  return j;
}
