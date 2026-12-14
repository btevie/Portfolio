/// <reference lib="webworker" />
import { auditInvoice } from "./engine";
import { baselinePolicy } from "../credits";
import { auditAllUncached } from "../data/selectors";
import type { AppState, Invoice } from "../types";
import type { AuditContext, AuditResult } from "./types";

/**
 * The heavy quant stage. Receives a plain-data copy of the invoice(s) and context, returns the AuditResult(s). No storage, no network.
 * A batch is one message: the structured clone keeps shared references, so the invoice history every item points at is copied once, not once per bill.
 */
type Item = { invoice: Invoice; ctx: AuditContext };
type Req = { id: number; invoice?: Invoice; ctx?: AuditContext; batch?: Item[]; kind?: "state"; state?: AppState; asOf?: string };
type Out = { ok: true; value: AuditResult } | { ok: false; error: string };
const run = ({ invoice, ctx }: Item): Out => { try { return { ok: true, value: auditInvoice(invoice, ctx) }; } catch (err) { return { ok: false, error: err instanceof Error ? err.message : "audit failed" }; } };
self.onmessage = (e: MessageEvent<Req>) => {
  const { id, batch } = e.data;
  const post = (self as unknown as Worker).postMessage.bind(self);
  if (e.data.kind === "state") { // the whole workspace in one message
    try { post({ id, ok: true, value: auditAllUncached(e.data.state!, baselinePolicy(e.data.state!), e.data.asOf) }); }
    catch (err) { post({ id, ok: false, error: err instanceof Error ? err.message : "audit failed" }); }
    return;
  }
  if (batch) post({ id, results: batch.map(run) });
  else { const r = run({ invoice: e.data.invoice!, ctx: e.data.ctx! }); post({ id, ...r }); }
};
