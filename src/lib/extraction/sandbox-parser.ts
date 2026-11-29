import type { EmlContent } from "./eml";
import { parseEmlOffThread } from "./parse-offthread";

/**
 * Parses a saved email inside a null-origin sandboxed iframe (see sandbox-entry.ts): the parser runs with no access to this
 * page's storage, DOM or network, under a hard time limit and size cap. If the sandbox cannot be created at all (no DOM, as in
 * tests) the isolated worker is used instead. A sandbox that times out or fails is a hard stop: the same hostile bytes are never
 * handed to the main thread to "try again".
 *
 * Honest limit of the time limit: it is a timer on this page. Where the browser runs a sandboxed frame in its own process (Chrome on
 * desktop does) the page stays responsive and the frame is destroyed when the timer fires. Where it shares this thread, a parse that
 * never returns would also hold up the timer; the 25 MB size cap and the parser's depth and part limits are what bound that case.
 */
export const SANDBOX_TIMEOUT_MS = 15_000;
export const SANDBOX_MAX_BYTES = 25 * 1024 * 1024;
let nextId = 1;

export async function parseEmlSandboxed(data: ArrayBuffer, timeoutMs = SANDBOX_TIMEOUT_MS): Promise<EmlContent> {
  if (data.byteLength > SANDBOX_MAX_BYTES) throw new Error("This email is larger than 25 MB, so it was not opened.");
  if (typeof document === "undefined") return parseEmlOffThread(data);
  return new Promise<EmlContent>((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts"); // deliberately no allow-same-origin: the frame gets an opaque origin
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none";
    frame.src = "/sandbox/parser.html";
    const id = nextId++;
    let done = false;
    const finish = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); window.removeEventListener("message", onMessage); frame.remove(); fn(); };
    const timer = setTimeout(() => finish(() => reject(new Error("Reading this email took too long, so it was stopped."))), timeoutMs);
    const onMessage = (e: MessageEvent) => {
      // Only our own frame, and only from an opaque ("null") origin: anything else is ignored.
      if (e.source !== frame.contentWindow || e.origin !== "null") return;
      const m = e.data as { ready?: boolean; id?: number; ok?: boolean; value?: EmlContent; error?: string } | null;
      if (!m || typeof m !== "object") return;
      if (m.ready) { frame.contentWindow?.postMessage({ id, kind: "eml", data }, "*", [data.slice(0)]); return; } // "*": the frame's origin is opaque; the window object is ours
      if (m.id !== id) return;
      if (m.ok && m.value && typeof m.value.text === "string" && Array.isArray(m.value.pdfs)) finish(() => resolve({ subject: String(m.value!.subject ?? ""), from: String(m.value!.from ?? ""), text: m.value!.text, pdfs: m.value!.pdfs }));
      else finish(() => reject(new Error(typeof m.error === "string" ? m.error : "This email could not be read.")));
    };
    window.addEventListener("message", onMessage);
    document.body.appendChild(frame);
  });
}
