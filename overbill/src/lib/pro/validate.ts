/** Checks for the saved parts added by the pro features. Anything invalid is dropped and counted; nothing here ever throws. */
import { parseISO } from "../audit/normalize";
import { MAX_RETAINER_EVENTS } from "./retainer";
import { ACTIVITY_MAX, verifyActivity } from "./event-log";
import type { ActivityChange, ActivityEntry, CreditEvent, Retainer } from "../types";

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, max: number): x is string => typeof x === "string" && x.length <= max;
const dec = (x: unknown): x is string => typeof x === "string" && /^-?\d{1,15}(\.\d{1,8})?$/.test(x);
const day = (x: unknown): x is string => typeof x === "string" && parseISO(x) !== null;
const KINDS = new Set(["linked", "unlinked", "applied", "refunded", "reversed", "note"]);
const safe = (k: string) => k !== "__proto__" && k !== "constructor" && k !== "prototype";

function event(x: unknown): x is CreditEvent {
  if (!isObj(x) || !str(x.id, 160) || !str(x.at, 40) || !KINDS.has(x.kind as string) || !str(x.text, 1200)) return false;
  return (x.amount === undefined || dec(x.amount)) && (x.date === undefined || day(x.date)) && (x.reference === undefined || str(x.reference, 200))
    && (x.invoiceId === undefined || str(x.invoiceId, 160)) && (x.invoiceLabel === undefined || str(x.invoiceLabel, 300)) && (x.reverses === undefined || str(x.reverses, 160));
}

export function cleanRetainers(x: unknown, vendorIds: Set<string>): { retainers?: Retainer[]; dropped: number } {
  if (x === undefined) return { dropped: 0 };
  if (!Array.isArray(x)) return { dropped: 1 };
  const out: Retainer[] = [], seen = new Set<string>();
  let dropped = 0;
  for (const r of x.slice(0, 500)) {
    if (!isObj(r) || !str(r.id, 80) || seen.has(r.id) || !str(r.vendorId, 160) || !vendorIds.has(r.vendorId) || !/^[A-Z]{3}$/.test(String(r.currency)) || !dec(r.amount) || r.amount.startsWith("-") || !day(r.receivedOn) || !str(r.label, 120) || !Array.isArray(r.events) || (r.reference !== undefined && !str(r.reference, 200))) { dropped++; continue; }
    const events = r.events.slice(0, MAX_RETAINER_EVENTS).filter(event);
    dropped += r.events.length - events.length;
    seen.add(r.id);
    out.push({ id: r.id, vendorId: r.vendorId, currency: r.currency as string, amount: r.amount, receivedOn: r.receivedOn, label: r.label, ...(r.reference ? { reference: r.reference as string } : {}), events });
  }
  dropped += Math.max(0, x.length - 500);
  return { ...(out.length ? { retainers: out } : {}), dropped };
}

const KIND = new Set(["edit", "triage", "decision", "rate", "dispute", "credit", "retainer", "import", "payment", "close", "undo", "other"]);
const CHANGE_KEYS = /^(invoices|vendors|contractRates|recovery|credits|retainers|decisions|decisionReasons|triage|snoozes|medicalBills|medicalVisits|medicalPlan|plan|guard|settings|user|ap\.payeeBaselines|ap\.verified|ap\.coding)$/;
function change(x: unknown): x is ActivityChange { return isObj(x) && typeof x.key === "string" && CHANGE_KEYS.test(x.key) && (x.id === undefined || (str(x.id, 600) && safe(x.id))) && (x.fields === undefined || (Array.isArray(x.fields) && x.fields.length <= 60 && x.fields.every((f) => str(f, 60) && safe(f)))); }

/** A saved log is kept as it is, even when its chain is broken: the break is what the person needs to see. Only entries that are not shaped like entries are dropped. */
export function cleanActivity(x: unknown): { activity?: ActivityEntry[]; dropped: number; broken?: number } {
  if (x === undefined) return { dropped: 0 };
  if (!Array.isArray(x)) return { dropped: 1 };
  const out: ActivityEntry[] = [];
  for (const e of x.slice(-ACTIVITY_MAX)) {
    if (!isObj(e) || !Number.isInteger(e.seq) || !str(e.at, 40) || !KIND.has(e.kind as string) || !str(e.label, 200) || !Array.isArray(e.changes) || !e.changes.every(change) || !/^[0-9a-f]{64}$/.test(String(e.prev)) || !/^[0-9a-f]{64}$/.test(String(e.hash)) || (e.undoes !== undefined && !Number.isInteger(e.undoes))) continue;
    out.push(e as unknown as ActivityEntry);
  }
  const dropped = Math.min(x.length, ACTIVITY_MAX) - out.length;
  const broken = verifyActivity(out);
  return { ...(out.length ? { activity: out } : {}), dropped, ...(broken >= 0 ? { broken } : {}) };
}
