import { parseEml, type EmlContent } from "./eml";

/** Replaced at build time (scripts/build-sandbox.mjs) with the bundled source of parse.worker.ts. Undefined when this file runs unbundled. */
declare const __PARSER_WORKER_SRC__: string | undefined;

/**
 * Runs inside a null-origin sandboxed iframe (sandbox="allow-scripts", no allow-same-origin). The browser gives that frame an opaque
 * origin, so even a parser exploit here cannot read localStorage, IndexedDB, cookies or the parent's DOM, and its own CSP
 * (default-src 'none') forbids any network request. It can only receive bytes and post a result back to its parent.
 *
 * The parse itself runs in a Web Worker started from a blob: URL inside this frame. A worker is its own thread, so a hostile email
 * that makes the parser spin can block neither this frame nor the page; when the parent's time limit fires it removes the frame and the
 * worker goes with it. Only when a worker cannot be created at all does the parse run in the frame itself.
 */
const MAX_BYTES = 25 * 1024 * 1024;

/** Parses in a worker, or returns null if none can be started. A worker that fails once it is running is an error, never a retry on this thread. */
function parseInWorker(data: ArrayBuffer): Promise<EmlContent> | null {
  if (typeof Worker === "undefined" || typeof __PARSER_WORKER_SRC__ !== "string") return null;
  let url: string, w: Worker;
  try { url = URL.createObjectURL(new Blob([__PARSER_WORKER_SRC__], { type: "text/javascript" })); w = new Worker(url); } catch { return null; }
  return new Promise<EmlContent>((resolve, reject) => {
    const done = () => { w.terminate(); URL.revokeObjectURL(url); };
    w.onmessage = (ev: MessageEvent<{ ok?: boolean; value?: EmlContent; error?: string }>) => {
      done();
      if (ev.data?.ok && ev.data.value) resolve(ev.data.value); else reject(new Error(typeof ev.data?.error === "string" ? ev.data.error : "Could not read the file."));
    };
    w.onerror = () => { done(); reject(new Error("The email could not be read.")); };
    w.postMessage({ id: 1, kind: "eml", data }, [data]);
  });
}
window.addEventListener("message", (e: MessageEvent) => {
  if (e.source !== window.parent || e.origin === "null") return; // only the page that framed us (a real origin, never another opaque frame) may talk to us
  const m = e.data as { id?: unknown; kind?: unknown; data?: unknown } | null;
  if (!m || typeof m.id !== "number" || m.kind !== "eml" || !(m.data instanceof ArrayBuffer)) return;
  const id = m.id, bytes: ArrayBuffer = m.data;
  void (async () => {
    try {
      if (bytes.byteLength > MAX_BYTES) throw new Error("File too large");
      const out = await (parseInWorker(bytes) ?? Promise.resolve(parseEml(bytes)));
      window.parent.postMessage({ id, ok: true, value: out }, "*", [...out.pdfs, ...(out.files ?? [])].map((p) => p.data)); // "*" is the only target for a null-origin frame; the payload is what the user dropped
    } catch (err) {
      window.parent.postMessage({ id, ok: false, error: err instanceof Error ? err.message : "Could not read the file." }, "*");
    }
  })();
});
window.parent.postMessage({ ready: true }, "*");
