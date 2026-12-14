import { AiBlocked, assertAiAllowed, loopbackOllamaUrl } from "./ai-guard";

/**
 * The only way Overbill talks to Ollama. The address must be Ollama on this computer (http://127.0.0.1:11434 or
 * http://localhost:11434, nothing else), a redirect is an error rather than something to follow (a redirect could carry the bill
 * to another host), no cookies or credentials go along, no referrer is sent, and the call is cut off after a time limit.
 * A medical bill is refused before anything is built.
 */
export interface OllamaOptions { medical?: boolean; text?: string; timeoutMs?: number }

export async function ollamaFetch(input: string | URL, init: RequestInit = {}, opts: OllamaOptions = {}): Promise<Response> {
  assertAiAllowed({ medical: opts.medical, text: opts.text });
  const url = loopbackOllamaUrl(String(input));
  if (!url) throw new AiBlocked("The AI endpoint must be Ollama on this computer.");
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 8000);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(url.href, { ...init, redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", mode: "cors", signal });
}
