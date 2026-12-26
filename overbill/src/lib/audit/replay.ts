import { canonicalize } from "../canonical-json";
import { auditAllUncached } from "../data/selectors";
import { baselinePolicy } from "../credits";
import { RULESET_VERSION, sha256Hex } from "../export-pack";
import { ENGINE_VERSION } from "../quant/provenance";
import { matcher, privateTerms, scrubData } from "../redact";
import { dayOf, todayISO } from "../calendar-date";
import type { AppState, AuditFinding, Invoice } from "../types";
import { normalizeVendor } from "./normalize";

export interface EvidenceBundle {
  generatedBy: "Overbill"; generatedAt: string; rulesetVersion: string; invoiceId: string;
  /** The calendar day the checks ran, on the person's own calendar, and the rule engine that ran them. A replay uses the same day. */
  asOf?: string; engineVersion?: string;
  /** SHA-256 seal of the bill as it was read in, when it has one. */
  billSha256?: string;
  inputs: Pick<AppState, "invoices" | "vendors" | "contractRates" | "recovery" | "credits" | "decisions" | "settings">;
  findings: AuditFinding[];
  timeline: { at: string; event: string }[];
  sha256: string;
  note: string;
}

/** The bill, its vendor's history and the settings: everything needed to run the checks again, and nothing about other vendors. */
function inputsFor(state: AppState, inv: Invoice): EvidenceBundle["inputs"] {
  const key = normalizeVendor(inv.vendorName);
  const invoices = state.invoices.filter((i) => normalizeVendor(i.vendorName) === key);
  const ids = new Set(invoices.map((i) => i.id)), vendorIds = new Set(invoices.map((i) => i.vendorId));
  const mine = (k: string) => [...ids].some((id) => k.startsWith(`${id}:`));
  return {
    invoices,
    vendors: state.vendors.filter((v) => vendorIds.has(v.id)),
    contractRates: state.contractRates.filter((c) => vendorIds.has(c.vendorId)),
    recovery: state.recovery.filter((r) => vendorIds.has(r.vendorId)),
    credits: state.credits.filter((c) => ids.has(c.creditId)),
    decisions: Object.fromEntries(Object.entries(state.decisions).filter(([k]) => mine(k))),
    settings: { ...state.settings, exceptions: state.settings.exceptions.filter((e) => vendorIds.has(e.vendorId)) },
  };
}

export function rerun(state: AppState, inputs: EvidenceBundle["inputs"], invoiceId: string, asOf?: string): AuditFinding[] {
  const s: AppState = { ...state, ...inputs };
  return auditAllUncached(s, baselinePolicy(s), asOf)[invoiceId]?.findings ?? [];
}

const digest = (b: Omit<EvidenceBundle, "sha256">) => sha256Hex(canonicalize(JSON.parse(JSON.stringify(b))));

export async function buildBundle(state: AppState, invoiceId: string, now = new Date()): Promise<EvidenceBundle | null> {
  const inv = state.invoices.find((i) => i.id === invoiceId);
  if (!inv) return null;
  const asOf = todayISO(now), inputs = inputsFor(state, inv), findings = rerun(state, inputs, invoiceId, asOf);
  const timeline = [
    { at: inv.date, event: "Invoice date" }, { at: inv.dueDate, event: "Due date" },
    ...(inv.createdAt > 1e11 ? [{ at: new Date(inv.createdAt).toISOString(), event: "Added to Overbill" }] : []),
    ...inputs.recovery.filter((r) => r.invoiceId === invoiceId).map((r) => ({ at: r.updatedAt, event: `Dispute "${r.title}": ${r.status}` })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const body: Omit<EvidenceBundle, "sha256"> = { generatedBy: "Overbill", generatedAt: now.toISOString(), rulesetVersion: RULESET_VERSION, invoiceId, asOf, engineVersion: ENGINE_VERSION, ...(inv.integrity ? { billSha256: inv.integrity.payloadSha256 } : {}), inputs, findings, timeline, note: "Findings are possible problems, not confirmed errors. Checks that compare across vendors only see this vendor here. The hash shows the file was not edited; it does not prove who produced it." };
  return { ...body, sha256: await digest(body) };
}

/**
 * Re-runs the checks from a bundle's own inputs, on the day the bundle was made. `engineChanged` says the rules have been
 * updated since, which can explain a different result.
 */
export async function replayBundle(state: AppState, bundle: EvidenceBundle): Promise<{ intact: boolean; reproduced: boolean; engineChanged?: true }> {
  const { sha256, ...body } = bundle;
  const ids = (f: AuditFinding[]) => f.map((x) => `${x.id}=${x.amountAtRisk}`).sort().join("|");
  const asOf = bundle.asOf ?? (dayOf(bundle.generatedAt) || undefined);
  return { intact: (await digest(body)) === sha256, reproduced: ids(rerun(state, bundle.inputs, bundle.invoiceId, asOf)) === ids(bundle.findings), ...(bundle.engineVersion && bundle.engineVersion !== ENGINE_VERSION ? { engineChanged: true as const } : {}) };
}

/**
 * The bundle for sharing: the bill, its findings and timeline with account numbers, addresses, phone numbers, card tails and
 * the person's own names masked. It leaves out history, settings and decisions, so it shows the case but cannot be re-run.
 */
export async function buildScrubbedBundle(state: AppState, invoiceId: string, now = new Date()) {
  const full = await buildBundle(state, invoiceId, now);
  const inv = state.invoices.find((i) => i.id === invoiceId);
  if (!full || !inv) return null;
  const { inputs: _inputs, sha256: _sha, ...rest } = full;
  const bill = { vendorName: inv.vendorName, number: inv.number, date: inv.date, dueDate: inv.dueDate, currency: inv.currency, total: inv.total, tax: inv.taxAmount,
    lineItems: inv.lineItems.map(({ description, quantity, unitPrice, total }) => ({ description, quantity, unitPrice, total })) };
  const body = scrubData({ ...rest, bill, redacted: true as const, note: "Privacy copy: account numbers, addresses, phone numbers, card tails and names are masked where recognised. Read it before sharing. It cannot be re-run; keep the full bundle for that. The hash shows this copy was not edited." }, matcher(privateTerms(state)));
  return { ...body, sha256: await sha256Hex(canonicalize(body)) };
}
