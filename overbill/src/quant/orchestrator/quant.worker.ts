/// <reference lib="webworker" />
import { runQuantAudit } from "./run";
import type { QuantAuditInput } from "./types";

/** Plain data in, plain data out. No network, no storage. */
self.onmessage = (e: MessageEvent<{ id: number; input: QuantAuditInput; hash: string }>) => {
  const { id, input, hash } = e.data, post = (self as unknown as Worker).postMessage.bind(self);
  try { post({ id, ok: true, value: runQuantAudit(input, undefined, hash) }); }
  catch (err) { post({ id, ok: false, error: err instanceof Error ? err.message : "audit failed" }); }
};
