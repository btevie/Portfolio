/**
 * Selective disclosure with salted SHA-256 commitments. NOT a zero-knowledge proof, and no proof that a bill is genuine:
 * the figures are the person's own. It only lets them share a few facts now and later show the hidden ones were not changed.
 */
import { canonicalize } from "../canonical-json";

export interface SharedProof {
  kind: "overbill-selective-disclosure"; version: 1; note: string;
  disclosed: Record<string, string>;
  /** Field name → SHA-256 of [name, value, salt]. */
  hidden: Record<string, string>;
  digest: string;
}
export interface PrivateKey { digest: string; fields: Record<string, { value: string; salt: string }> }

export const PROOF_NOTE = "Self-reported from the sender's own records. Not verified by the vendor or by Overbill. Hidden fields are salted SHA-256 commitments; this is not a zero-knowledge proof.";

const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const sha = async (v: unknown) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalize(v))));

export async function makeProof(disclosed: Record<string, string>, secret: Record<string, string>): Promise<{ proof: SharedProof; key: PrivateKey }> {
  const hidden: Record<string, string> = {}, fields: PrivateKey["fields"] = {};
  for (const [name, value] of Object.entries(secret)) {
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
    fields[name] = { value, salt };
    hidden[name] = await sha([name, value, salt]);
  }
  const digest = await sha({ disclosed, hidden, note: PROOF_NOTE });
  return { proof: { kind: "overbill-selective-disclosure", version: 1, note: PROOF_NOTE, disclosed, hidden, digest }, key: { digest, fields } };
}

/** Which opened fields match the commitments, or why the shared file does not hold together. */
export async function checkProof(proof: SharedProof, key?: PrivateKey): Promise<{ intact: boolean; matches: string[]; mismatches: string[] }> {
  const intact = proof.digest === (await sha({ disclosed: proof.disclosed, hidden: proof.hidden, note: proof.note }));
  const matches: string[] = [], mismatches: string[] = [];
  for (const [name, f] of Object.entries(key?.fields ?? {})) ((await sha([name, f.value, f.salt])) === proof.hidden[name] ? matches : mismatches).push(name);
  return { intact, matches, mismatches };
}
