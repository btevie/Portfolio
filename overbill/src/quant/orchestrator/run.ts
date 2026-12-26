import { ENGINES } from "./engines";
import { runEngine } from "./guard";
import { inputHash } from "./key";
import { QUANT_ENGINE_VERSION } from "./version";
import type { AuditItem, Engine, QuantAuditInput, QuantAuditResult } from "./types";

export class AuditCancelled extends Error {
  override name = "AbortError";
  constructor() { super("The audit was cancelled."); }
}
export const stopIf = (signal?: AbortSignal) => { if (signal?.aborted) throw new AuditCancelled(); };

const result = (input: QuantAuditInput, items: AuditItem[], hash = inputHash(input)): QuantAuditResult => ({ invoiceId: input.invoiceId, engineVersion: QUANT_ENGINE_VERSION, inputHash: hash, items });

function billOf(input: QuantAuditInput) {
  const inv = input.invoices.find((i) => i.id === input.invoiceId);
  if (!inv) throw new Error("That bill is not in the audit input.");
  return inv;
}

/** Every engine over one bill, in a fixed order. Same input, same result: no clock, no unseeded randomness, no storage. */
export function runQuantAudit(input: QuantAuditInput, engines: readonly Engine[] = ENGINES, hash?: string): QuantAuditResult {
  const inv = billOf(input);
  return result(input, engines.map((e) => runEngine(e, input, inv)), hash);
}

const breathe = () => new Promise<void>((done) => setTimeout(done, 0));

/** The same audit on the page's own thread, one engine at a time so taps and animation get a turn between them. */
export async function runQuantAuditYielding(input: QuantAuditInput, signal?: AbortSignal, engines: readonly Engine[] = ENGINES, hash?: string): Promise<QuantAuditResult> {
  const inv = billOf(input), items: AuditItem[] = [];
  for (const e of engines) {
    await breathe();
    stopIf(signal);
    items.push(runEngine(e, input, inv));
  }
  return result(input, items, hash);
}
