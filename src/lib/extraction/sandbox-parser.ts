import type { EmlContent } from "./eml";
import { parseEmlOffThread } from "./parse-offthread";

/**
 * Parses a saved email inside a null-origin sandboxed iframe (see sandbox-entry.ts): the parser runs with no access to this
 * page's storage, DOM or network, under a hard time limit and size cap. If the sandbox cannot be created at all (no DOM, as in
 * tests) the isolated worker is used instead. A sandbox that times out or fails is a hard stop: the same hostile bytes are never
 * handed to the main thread to "try again".
 *
 * The time limit is real: the parse runs in a worker inside the frame (see sandbox-entry.ts), a separate thread, so a parse that never
 * returns blocks neither the page nor this timer. When the timer fires the frame is removed and its worker is destroyed with it.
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
      if (m.ok && m.value && typeof m.value.text === "string" && Array.isArray(m.value.pdfs)) finish(() => resolve({ subject: String(m.value!.subject ?? ""), from: String(m.value!.from ?? ""), text: m.value!.text, pdfs: m.value!.pdfs, ...(typeof m.value!.date === "string" ? { date: m.value!.date } : {}), ...(Array.isArray(m.value!.files) ? { files: m.value!.files } : {}), ...(Array.isArray(m.value!.billLines) ? { billLines: m.value!.billLines.filter((l) => typeof l === "string") } : {}), ...(m.value!.hold === true ? { hold: true } : {}), ...(typeof m.value!.replyTo === "string" ? { replyTo: m.value!.replyTo.slice(0, 300) } : {}), ...(typeof m.value!.returnPath === "string" ? { returnPath: m.value!.returnPath.slice(0, 300) } : {}), ...(Array.isArray(m.value!.warnings) ? { warnings: m.value!.warnings.filter((l) => typeof l === "string").slice(0, 8).map((l) => l.slice(0, 400)) } : {}) }));
      else finish(() => reject(new Error(typeof m.error === "string" ? m.error : "This email could not be read.")));
    };
    window.addEventListener("message", onMessage);
    document.body.appendChild(frame);
  });
}
