/// <reference lib="webworker" />
import { analyzeCsv, type SavedMaps } from "./extraction/csv-map";
import { runRecon, type ReconInput } from "./recon";

/**
 * Heavy pure work kept off the page's thread: large reconciliation runs and big CSV column analysis.
 * Receives plain data, returns plain data. No network, no storage (saved CSV mappings are passed in by the page).
 */
type Req = { id: number; kind: "recon"; input: ReconInput } | { id: number; kind: "csv"; text: string; saved: SavedMaps };

self.onmessage = (e: MessageEvent<Req>) => {
  const m = e.data;
  try {
    const value = m.kind === "recon" ? runRecon(m.input) : analyzeCsv(m.text, m.saved);
    (self as unknown as Worker).postMessage({ id: m.id, ok: true, value });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : "Could not finish the check." });
  }
};
