/**
 * A sealed record of one reconciliation run: its inputs, the day, the versions of the rules and what came out. Replaying it
 * gives the same answer or says why not. It holds your bills in clear, so nothing here stores or sends it; a caller that keeps
 * one must keep it in the vault. The hash shows it was not edited, not who made it.
 */
import { canonicalize } from "../canonical-json";
import { RULESET_VERSION, sha256Hex } from "../export-pack";
import { ENGINE_VERSION } from "../quant/provenance";
import type { ReconFinding } from "./common";
import { runRecon, type ReconInput } from "./index";

/** Raise this whenever a reconciliation rule can answer differently for the same input. The pinned test in envelope.test.ts insists. */
export const RECON_VERSION = "2026.12.25-1";

export interface Outcome { id: string; kind: string; severity: string; amount: string; currency: string; date: string }
export interface ReconEnvelope {
  format: "overbill.recon-envelope/1";
  versions: { recon: string; ruleset: string; engine: string };
  inputs: ReconInput;
  outcomes: Outcome[];
  sha256: string;
}
export type Replay =
  | { status: "reproduced" }
  | { status: "tampered" }
  /** Made by other rules: it is not re-run, because a difference would say nothing. */
  | { status: "version_mismatch"; differs: string[] }
  | { status: "diverged"; missing: string[]; added: string[] };

const VERSIONS = { recon: RECON_VERSION, ruleset: RULESET_VERSION, engine: ENGINE_VERSION };
/** The wording is left out: it follows the reader's number format, not the rules. */
export const outcomesOf = (findings: readonly ReconFinding[]): Outcome[] =>
  findings.map(({ id, kind, severity, amount, currency, date }) => ({ id, kind, severity, amount, currency, date })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const digest = (body: Omit<ReconEnvelope, "sha256">) => sha256Hex(canonicalize(body));

export async function sealRecon(input: ReconInput): Promise<ReconEnvelope> {
  const { invoices, recovery, vendors, credits, ap, medicalBills } = input.state as ReconInput["state"] & { medicalBills?: unknown };
  // Only the parts of the app state the checks read.
  const inputs = plain<ReconInput>({ ...input, state: { invoices, recovery, vendors, credits, ap, medicalBills } as ReconInput["state"] });
  const body = { format: "overbill.recon-envelope/1" as const, versions: { ...VERSIONS }, inputs, outcomes: outcomesOf(runRecon(plain(inputs)).findings) };
  return { ...body, sha256: await digest(body) };
}

export async function replayRecon(envelope: ReconEnvelope): Promise<Replay> {
  const { sha256, ...body } = envelope;
  if ((await digest(body)) !== sha256) return { status: "tampered" };
  const differs = (Object.keys(VERSIONS) as (keyof typeof VERSIONS)[]).filter((k) => body.versions[k] !== VERSIONS[k]);
  if (differs.length) return { status: "version_mismatch", differs };
  const now = outcomesOf(runRecon(plain(body.inputs)).findings).map((o) => canonicalize(o)), then = body.outcomes.map((o) => canonicalize(o));
  const missing = then.filter((o) => !now.includes(o)), added = now.filter((o) => !then.includes(o));
  return missing.length || added.length ? { status: "diverged", missing, added } : { status: "reproduced" };
}
