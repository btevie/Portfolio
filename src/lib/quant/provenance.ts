/**
 * Where a finding came from, in a form that can be checked later. Each finding gets a record of the rule and engine version that made it, a
 * digest of every input that could change it (the bill, the earlier bills it was compared with, the contract rates, the settings), and the
 * lines and figures it points at. The same inputs always give the same digest, so a dispute pack can say "this is what the audit saw" and
 * anyone can re-run it and get the same answer. A hash chain over the records means one cannot be changed or dropped unnoticed.
 */
import type { AuditFinding, Invoice } from "../types";
import type { AuditContext } from "../audit/types";
import { canonical, sha256Hex } from "../state-ledger";
import version from "./engine-version.json";

/** Bumped (with the fingerprint in engine-version.json) whenever a rule's output changes on purpose. */
export const ENGINE_VERSION: string = version.version;

export interface Provenance {
  findingId: string; ruleId: string; engineVersion: string;
  /** Digest of the inputs the audit used for this bill. */
  inputsDigest: string;
  /** Digest of the finding itself (its text and amounts), so a reworded or re-priced finding is a different record. */
  findingDigest: string;
  /** Ids of the earlier bills compared with, oldest first. */
  comparedWith: string[];
  /** What the finding points at: the figures it states. */
  cites: { expected: string; actual: string; difference: string; amountAtRisk: string; evidence: string[] };
}

/** The inputs that decide a bill's findings, in a stable order and without anything else (no timestamps of the audit run, no ids it made up). */
export function inputsOf(inv: Invoice, ctx: AuditContext) {
  const earlier = ctx.invoices.filter((i) => i.id !== inv.id).map((i) => i.id).sort();
  return { invoice: inv, earlier: ctx.invoices.filter((i) => i.id !== inv.id).sort((a, b) => (a.id < b.id ? -1 : 1)), earlierIds: earlier, contractRates: ctx.contractRates, vendor: ctx.vendor, config: ctx.config, today: ctx.today };
}
export const inputsDigest = (inv: Invoice, ctx: AuditContext): string => sha256Hex(canonical(inputsOf(inv, ctx)));

export function provenanceOf(f: AuditFinding, inv: Invoice, ctx: AuditContext, digest = inputsDigest(inv, ctx)): Provenance {
  const comparedWith = [...ctx.invoices].filter((i) => i.id !== inv.id && i.vendorId === inv.vendorId).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1)).map((i) => i.id);
  return {
    findingId: f.id, ruleId: f.ruleId, engineVersion: ENGINE_VERSION, inputsDigest: digest,
    findingDigest: sha256Hex(canonical({ id: f.id, ruleId: f.ruleId, expected: f.expected, actual: f.actual, difference: f.difference, amountAtRisk: f.amountAtRisk, title: f.title, evidence: f.evidence })),
    comparedWith, cites: { expected: f.expected, actual: f.actual, difference: f.difference, amountAtRisk: f.amountAtRisk, evidence: f.evidence },
  };
}

export interface SealedFindings { records: Provenance[]; links: string[]; head: string }
/** Chains the records in order: each link covers the one before, so an edit, a removal or a reorder changes the head. */
export function sealFindings(records: Provenance[]): SealedFindings {
  let prev = sha256Hex("overbill-findings-genesis");
  const links = records.map((r) => (prev = sha256Hex(`${prev}|${canonical(r)}`)));
  return { records, links, head: prev };
}
export function verifySealed(s: SealedFindings): boolean {
  let prev = sha256Hex("overbill-findings-genesis");
  if (s.links.length !== s.records.length) return false;
  for (let i = 0; i < s.records.length; i++) { prev = sha256Hex(`${prev}|${canonical(s.records[i])}`); if (prev !== s.links[i]) return false; }
  return prev === s.head;
}
