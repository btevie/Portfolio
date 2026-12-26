import { reconSnapshot } from "../recon/store";
import { D, Decimal, str2 } from "../audit/money";
import { caseFigures } from "../recovery";
import type { AppState } from "../types";
import { dealStatuses } from "./deals";
import { canonical, sha256Hex } from "../state-ledger";
import { migrateChecked, SCHEMA_VERSION } from "../data/snapshot";

/**
 * "100% yours": what the person kept against what a negotiation app would have taken.
 * The 35%-60% range is the fee those apps typically charge on savings. It is an assumption, shown as one, and per currency (never summed across).
 */
export const BROKER_CUT = { low: "0.35", high: "0.60" } as const;

export interface KeptLine { label: string; amount: string; basis: string }
export interface Ledger {
  currency: string;
  kept: string;
  lines: KeptLine[];
  /** Fees a 35%-60% broker would have charged on `kept`. */
  feeLow: string;
  feeHigh: string;
  /** What the person would have left after the broker's cut, best and worst case. */
  leftHigh: string;
  leftLow: string;
}

/** Money that came back to the person, confirmed by them or by a bill: refunds and applied credit on cases, and deals that showed up on a bill. */
export function sovereigntyLedgers(state: Pick<AppState, "invoices" | "recovery" | "guard">, asOf: string): Ledger[] {
  const by = new Map<string, { cases: Decimal; deals: Decimal; nCases: number; nDeals: number }>();
  const slot = (c: string) => { const v = by.get(c) ?? { cases: D(0), deals: D(0), nCases: 0, nDeals: 0 }; by.set(c, v); return v; };
  for (const r of state.recovery) {
    if (r.source === "demo") continue;
    const f = caseFigures(r);
    if (f.resolved.gt(0)) { const v = slot(r.currency); v.cases = v.cases.plus(f.resolved); v.nCases++; }
  }
  for (const s of dealStatuses(state, asOf)) {
    let landed = D(s.landedTotal);
    // A credit that is already counted as a refund on a dispute with the same vendor is not counted twice.
    if (s.deal.kind === "credit" && state.recovery.some((r) => r.source !== "demo" && r.vendorId === s.deal.vendorId && r.currency === s.deal.currency && r.updatedAt >= s.deal.promisedOn && caseFigures(r).resolved.gte(landed))) landed = D(0);
    if (landed.gt(0)) { const v = slot(s.deal.currency); v.deals = v.deals.plus(landed); v.nDeals++; }
  }
  return [...by].map(([currency, v]) => {
    const kept = v.cases.plus(v.deals);
    const feeLow = kept.times(BROKER_CUT.low), feeHigh = kept.times(BROKER_CUT.high);
    const lines: KeptLine[] = [];
    if (v.nCases) lines.push({ label: "Refunds and credit from disputes", amount: str2(v.cases), basis: `${v.nCases} case${v.nCases === 1 ? "" : "s"}, as you recorded them` });
    if (v.nDeals) lines.push({ label: "Promised discounts that landed", amount: str2(v.deals), basis: `${v.nDeals} deal${v.nDeals === 1 ? "" : "s"}, matched to your bills to the cent` });
    return { currency, kept: str2(kept), lines, feeLow: str2(feeLow), feeHigh: str2(feeHigh), leftHigh: str2(kept.minus(feeLow)), leftLow: str2(kept.minus(feeHigh)) };
  }).filter((l) => D(l.kept).gt(0)).sort((a, b) => D(b.kept).comparedTo(D(a.kept)));
}

/** One file with everything kept in this browser, so leaving takes one click. */
export const WORKSPACE_KIND = "overbill-workspace";
export interface WorkspaceManifest {
  /** Records in the state at export, so an import can say what it is about to bring in. */
  counts: Record<string, number>;
  /** SHA-256 of the canonical form of everything below, so a truncated or edited file is noticed before it replaces anything. */
  sha256: string;
}
export interface WorkspaceFile { kind: typeof WORKSPACE_KIND; version: 3; schema: number; exportedAt: string; manifest: WorkspaceManifest; state: AppState; subscriptions: unknown; money?: unknown; leverage?: unknown }

const COUNTED = ["invoices", "vendors", "recovery", "contractRates", "credits"] as const;
const countsOf = (state: unknown): Record<string, number> => {
  const o = (state ?? {}) as Record<string, unknown>;
  return Object.fromEntries(COUNTED.map((k) => [k, Array.isArray(o[k]) ? (o[k] as unknown[]).length : 0]));
};
// `recon` joins the hash only when the file has it, so backups made before it existed still verify.
const payloadHash = (p: { state: unknown; subscriptions: unknown; money?: unknown; leverage?: unknown; recon?: unknown }) => sha256Hex(canonical({ state: p.state, subscriptions: p.subscriptions ?? null, money: p.money ?? null, leverage: p.leverage ?? null, ...(p.recon !== undefined ? { recon: p.recon } : {}) }));

export function workspaceFile(state: AppState, subscriptions: unknown, money?: unknown, leverage?: unknown, now = new Date(), recon: unknown = reconSnapshot()): string {
  // Keep the original three-argument `(state, subscriptions, date)` form readable for existing callers.
  if (money instanceof Date) { now = money; money = undefined; }
  const parts = { state, subscriptions, ...(money !== undefined ? { money } : {}), ...(leverage !== undefined ? { leverage } : {}), ...(recon !== undefined ? { recon } : {}) };
  const file: WorkspaceFile = { kind: WORKSPACE_KIND, version: 3, schema: SCHEMA_VERSION, exportedAt: now.toISOString(), manifest: { counts: countsOf(state), sha256: payloadHash(parts) }, ...parts };
  return JSON.stringify(file, null, 2);
}

export interface WorkspaceRead {
  /** The app state as JSON, upgraded to this version's shape. */
  state: string; subscriptions: unknown; money?: unknown; leverage?: unknown; recon?: unknown;
  exportedAt?: string; schema: number;
  /** verified: the checksum matches. unsigned: an older file with no checksum. mismatch: changed or damaged after export. */
  integrity: "verified" | "unsigned" | "mismatch";
  counts?: Record<string, number>;
  /** Set when an upgrade step was skipped because it would have lost records. */
  problem?: string;
}
export type WorkspaceInspection = { ok: true; ws: WorkspaceRead } | { ok: false; reason: "not-a-workspace" | "newer" | "damaged"; message: string };

/** Looks inside a workspace file without touching anything: refuses newer files, checks the checksum, and upgrades older state. */
export function inspectWorkspace(raw: string): WorkspaceInspection {
  let x: Record<string, unknown> | null;
  try { x = JSON.parse(raw) as Record<string, unknown> | null; } catch { return { ok: false, reason: "not-a-workspace", message: "That file is not an Overbill backup." }; }
  if (!x || x.kind !== WORKSPACE_KIND || typeof x.state !== "object" || x.state === null || bundlePartsProblem(x)) return { ok: false, reason: "not-a-workspace", message: "That file is not an Overbill backup." };
  const version = x.version, schema = typeof x.schema === "number" && Number.isInteger(x.schema) ? x.schema : version === 1 ? 1 : 2;
  if (version !== 1 && version !== 2 && version !== 3) return { ok: false, reason: "newer", message: "This backup was made by a newer Overbill. Update Overbill, then import it. Nothing was changed." };
  if (schema > SCHEMA_VERSION) return { ok: false, reason: "newer", message: `This backup uses data layout ${schema}; this Overbill understands up to ${SCHEMA_VERSION}. Update Overbill, then import it. Nothing was changed.` };
  const parts = { state: x.state, subscriptions: x.subscriptions ?? null, ...(x.money !== undefined ? { money: x.money } : {}), ...(x.leverage !== undefined ? { leverage: x.leverage } : {}), ...(x.recon !== undefined ? { recon: x.recon } : {}) };
  const m = x.manifest as Partial<WorkspaceManifest> | undefined;
  if (version === 3 && !(m && typeof m.sha256 === "string")) return { ok: false, reason: "damaged", message: "This backup should carry a checksum but has none: it was changed or cut short after it was saved. Nothing was changed." };
  const integrity = version === 3 && m && typeof m.sha256 === "string" ? (m.sha256 === payloadHash(parts) ? "verified" : "mismatch") : "unsigned";
  if (integrity === "mismatch") return { ok: false, reason: "damaged", message: "This backup's checksum does not match its contents: it was changed or damaged after it was saved. Nothing was changed." };
  const moved = migrateChecked(JSON.stringify(x.state), schema);
  return { ok: true, ws: { state: moved.raw, subscriptions: x.subscriptions ?? null, ...(x.money !== undefined ? { money: x.money } : {}), ...(x.leverage !== undefined ? { leverage: x.leverage } : {}), ...(x.recon !== undefined ? { recon: x.recon } : {}), ...(typeof x.exportedAt === "string" ? { exportedAt: x.exportedAt } : {}), schema, integrity, ...(m?.counts && typeof m.counts === "object" ? { counts: m.counts as Record<string, number> } : {}), ...(moved.problem ? { problem: moved.problem } : {}) } };
}

/** The first extra section of a workspace file that has the wrong shape, in plain words, or null. Checked before anything is applied. */
export function bundlePartsProblem(x: Record<string, unknown>): string | null {
  for (const k of ["subscriptions", "money", "leverage", "recon"] as const) {
    const v = x[k];
    if (v === undefined || (v === null && k === "subscriptions")) continue;
    if (typeof v !== "object" || v === null || Array.isArray(v)) return `The "${k}" part of that workspace file is not valid.`;
  }
  return null;
}

/** Splits a workspace file into the state JSON the normal restore reads and its local side stores. Null when it is not a usable workspace file. */
export function readWorkspace(raw: string): { state: string; subscriptions: unknown; money?: unknown; leverage?: unknown; recon?: unknown } | null {
  const r = inspectWorkspace(raw);
  if (!r.ok) return null;
  const { state, subscriptions, money, leverage, recon } = r.ws;
  return { state, subscriptions, ...(money !== undefined ? { money } : {}), ...(leverage !== undefined ? { leverage } : {}), ...(recon !== undefined ? { recon } : {}) };
}
