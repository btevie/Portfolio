import { parseEml } from "./eml";

/**
 * Runs inside a null-origin sandboxed iframe (sandbox="allow-scripts", no allow-same-origin). The browser gives that frame an opaque
 * origin, so even a parser exploit here cannot read localStorage, IndexedDB, cookies or the parent's DOM, and its own CSP
 * (default-src 'none') forbids any network request. It can only receive bytes and post a result back to its parent.
 */
const MAX_BYTES = 25 * 1024 * 1024;
window.addEventListener("message", (e: MessageEvent) => {
  if (e.source !== window.parent || e.origin === "null") return; // only the page that framed us (a real origin, never another opaque frame) may talk to us
  const m = e.data as { id?: unknown; kind?: unknown; data?: unknown } | null;
  if (!m || typeof m.id !== "number" || m.kind !== "eml" || !(m.data instanceof ArrayBuffer)) return;
  try {
    if (m.data.byteLength > MAX_BYTES) throw new Error("File too large");
    const out = parseEml(m.data);
    window.parent.postMessage({ id: m.id, ok: true, value: out }, "*", out.pdfs.map((p) => p.data)); // "*" is the only target for a null-origin frame; the payload is what the user dropped
  } catch (err) {
    window.parent.postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : "Could not read the file." }, "*");
  }
});
window.parent.postMessage({ ready: true }, "*");
