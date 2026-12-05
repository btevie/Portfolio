import { auditOne } from "../../data/selectors";
import { canonical, sha256Hex } from "../../state-ledger";
import type { AppState } from "../../types";

/**
 * SHA-256 receipts over everything that decides an audit: invoices, rule settings, rates, vendors, credits, decisions and claims.
 * A receipt lets anyone with the same data rerun the audit for the same day and compare digests. It shows that something changed;
 * it is not a signature and does not prove who made it.
 */
export const RECEIPT_VERSION = 1;
const digest = (v: unknown) => sha256Hex(canonical(v));

export interface Leaf { id: string; hash: string }

export function auditLeaves(state: AppState): Leaf[] {
  const items: [string, unknown][] = [
    ["params:settings", state.settings], ["params:rates", state.contractRates], ["params:vendors", state.vendors], ["params:credits", state.credits], ["params:medical", state.medicalBills ?? {}],
    ...state.invoices.map((i): [string, unknown] => [`invoice:${i.id}`, i]),
    ...Object.entries(state.decisions).map(([k, v]): [string, unknown] => [`decision:${k}`, { decision: v, reason: state.decisionReasons?.[k] }]),
    ...state.recovery.map((r): [string, unknown] => [`claim:${r.id}`, r]),
  ];
  return items.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([id, v]) => ({ id, hash: sha256Hex(`\u0000${id}\n${digest(v)}`) }));
}

const parent = (a: string, b: string) => sha256Hex(`\u0001${a}${b}`);
export interface Step { side: "L" | "R"; hash: string }

export function merkleRoot(hashes: string[]): string {
  if (!hashes.length) return sha256Hex("overbill-empty");
  let level = hashes;
  while (level.length > 1) level = Array.from({ length: Math.ceil(level.length / 2) }, (_, i) => (2 * i + 1 < level.length ? parent(level[2 * i], level[2 * i + 1]) : level[2 * i]));
  return level[0];
}
export function merklePath(hashes: string[], index: number): Step[] {
  const path: Step[] = [];
  let level = hashes, i = index;
  while (level.length > 1) {
    const s = i ^ 1;
    if (s < level.length) path.push({ side: s < i ? "L" : "R", hash: level[s] });
    level = Array.from({ length: Math.ceil(level.length / 2) }, (_, k) => (2 * k + 1 < level.length ? parent(level[2 * k], level[2 * k + 1]) : level[2 * k]));
    i >>= 1;
  }
  return path;
}
export const followPath = (leaf: string, path: Step[]) => path.reduce((h, s) => (s.side === "L" ? parent(s.hash, h) : parent(h, s.hash)), leaf);

/** Linear chain over the same leaves: each link commits to everything before it. */
export const chainHead = (leaves: Leaf[]) => leaves.reduce((prev, l) => sha256Hex(`${prev}\n${l.id}\n${l.hash}`), sha256Hex("overbill-proof-genesis"));

export interface AuditReceipt {
  v: number;
  asOf: string;
  invoiceId: string;
  invoiceLeaf: string;
  invoicePath: Step[];
  root: string;
  chainHead: string;
  /** One digest per finding the replayed audit produces, with the decision and claim digests that go with it. */
  findings: { id: string; digest: string; decision: string; claims: string[] }[];
  replaySeed: string;
  receiptHash: string;
}

export function buildReceipt(state: AppState, invoiceId: string, asOf: string): AuditReceipt | null {
  const result = auditOne(state, invoiceId, asOf);
  if (!result) return null;
  const leaves = auditLeaves(state), hashes = leaves.map((l) => l.hash), index = leaves.findIndex((l) => l.id === `invoice:${invoiceId}`);
  const root = merkleRoot(hashes);
  const body = {
    v: RECEIPT_VERSION, asOf, invoiceId, invoiceLeaf: hashes[index], invoicePath: merklePath(hashes, index), root, chainHead: chainHead(leaves),
    findings: result.findings.map((f) => ({ id: f.id, digest: digest(f), decision: state.decisions[f.id] ?? "open", claims: state.recovery.filter((r) => r.findingId === f.id).map(digest) })),
    replaySeed: sha256Hex(`replay\n${root}\n${invoiceId}\n${asOf}`),
  };
  return { ...body, receiptHash: digest(body) };
}

export type ReceiptCheck = { ok: boolean; problems: string[] };

/** Checks the receipt against itself, then replays the audit on the data in hand and reports every difference. */
export function verifyReceipt(input: unknown, state: AppState): ReceiptCheck {
  const r = input as AuditReceipt;
  if (!r || typeof r !== "object" || r.v !== RECEIPT_VERSION || typeof r.receiptHash !== "string" || typeof r.invoiceId !== "string" || typeof r.asOf !== "string" || !Array.isArray(r.findings) || !Array.isArray(r.invoicePath)) return { ok: false, problems: ["This is not an Overbill audit receipt."] };
  try {
    const { receiptHash, ...body } = r;
    if (digest(body) !== receiptHash) return { ok: false, problems: ["The receipt itself was edited: its own hash does not match."] };
    if (followPath(r.invoiceLeaf, r.invoicePath) !== r.root) return { ok: false, problems: ["The invoice proof path does not lead to the receipt's root."] };
    const now = buildReceipt(state, r.invoiceId, r.asOf);
    if (!now) return { ok: false, problems: ["That invoice is no longer here."] };
    const problems: string[] = [];
    if (now.invoiceLeaf !== r.invoiceLeaf) problems.push("The invoice figures changed.");
    const was = new Map(r.findings.map((f) => [f.id, f])), is = new Map(now.findings.map((f) => [f.id, f]));
    for (const [id, f] of was) {
      const g = is.get(id);
      if (!g) problems.push(`Finding no longer produced: ${id}`);
      else {
        if (g.digest !== f.digest) problems.push(`Finding changed on replay: ${id}`);
        if (g.decision !== f.decision) problems.push(`Decision changed: ${id}`);
        if (g.claims.join() !== f.claims.join()) problems.push(`Claim changed: ${id}`);
      }
    }
    for (const id of is.keys()) if (!was.has(id)) problems.push(`New finding on replay: ${id}`);
    if (!problems.length && now.root !== r.root) problems.push("This invoice replays identically, but other data or settings changed since the receipt.");
    return { ok: !problems.length, problems };
  } catch { return { ok: false, problems: ["The receipt could not be read."] }; }
}
