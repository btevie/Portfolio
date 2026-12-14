/// <reference lib="webworker" />
import { parseEml } from "./eml";

/**
 * Off-thread parsing for the input type that can be large and is pure string work: saved emails (a 10 MB .eml is turned
 * into a string and walked part by part). The page stays responsive while a batch is read.
 * Nothing here touches the network or storage; it only receives bytes or text and returns the parsed result.
 */
type Req = { id: number; kind: "eml"; data: ArrayBuffer };

self.onmessage = (e: MessageEvent<Req>) => {
  const m = e.data;
  try {
    const out = parseEml(m.data);
    (self as unknown as Worker).postMessage({ id: m.id, ok: true, value: out }, [...out.pdfs, ...(out.files ?? [])].map((p) => p.data));
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : "Could not read the file." });
  }
};
