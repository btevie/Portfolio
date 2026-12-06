"use client";
import { useSyncExternalStore } from "react";
import { D, str2 } from "../audit/money";
import { parseISO } from "../audit/normalize";
import type { Cancellation } from "./cancel";
import { ACCOUNT_KINDS, isCategory, validateSplit, type Account, type AccountKind, type Budgets, type Goal, type ManualTxn, type Payday, type Rule, type SplitPart } from "./engine";
import { NEG_CATEGORIES, type Negotiation } from "./negotiate";
import { sideStore } from "@/lib/data/side-store";
import { applySweep, type SweepEvent } from "./sweep";

/** Balances, budgets, goals and cancellations. Kept apart from the bill data, in this browser only; nothing is sent anywhere. */
const KEY = "overbill:money:v1";
export interface MoneyStore {
  accounts: Account[]; payday: Payday | null; goals: Goal[]; budgets: Budgets; rules: Rule[]; manual: ManualTxn[]; splits: Record<string, SplitPart[]>;
  cancellations: Cancellation[]; dismissed: string[]; negotiations: Negotiation[]; swept: Record<string, string>;
}
export const EMPTY_MONEY: MoneyStore = { accounts: [], payday: null, goals: [], budgets: {}, rules: [], manual: [], splits: {}, cancellations: [], dismissed: [], negotiations: [], swept: {} };

const ISO = (v: unknown): v is string => typeof v === "string" && parseISO(v) !== null;
const AMT = (v: unknown): v is string => typeof v === "string" && /^\d{1,12}(\.\d{1,2})?$/.test(v);
const STR = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const CUR = (v: unknown) => (typeof v === "string" && /^[A-Za-z]{3}$/.test(v) ? v.toUpperCase() : null);
const arr = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const rec = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Drops anything malformed, so a damaged or hand-edited entry can never break the screens or the math. */
export function cleanMoney(raw: unknown): MoneyStore {
  const o = rec(raw);
  const accounts: Account[] = [];
  for (const a of arr(o.accounts, 100).map(rec)) { const c = CUR(a.currency); if (STR(a.id, 40) && STR(a.name, 60) && ACCOUNT_KINDS.some((k) => k.id === a.kind) && AMT(a.balance) && c) accounts.push({ id: STR(a.id, 40), name: STR(a.name, 60), kind: a.kind as AccountKind, balance: a.balance, currency: c, ...(typeof a.spendable === "boolean" ? { spendable: a.spendable } : {}) }); }
  const pd = rec(o.payday);
  const payday: Payday | null = ISO(pd.next) && ["weekly", "biweekly", "monthly"].includes(pd.cadence as string) ? { next: pd.next, cadence: pd.cadence as Payday["cadence"] } : null;
  const goals: Goal[] = [];
  for (const g of arr(o.goals, 50).map(rec)) { const c = CUR(g.currency); if (STR(g.id, 40) && STR(g.name, 60) && AMT(g.target) && D(g.target).gt(0) && AMT(g.saved) && c) goals.push({ id: STR(g.id, 40), name: STR(g.name, 60), target: g.target, saved: g.saved, currency: c, ...(AMT(g.setAside) ? { setAside: g.setAside } : {}) }); }
  const budgets: Budgets = {};
  for (const [k, v] of Object.entries(rec(o.budgets))) if (isCategory(k) && AMT(v) && D(v).gt(0)) budgets[k] = v;
  const rules: Rule[] = [];
  for (const r of arr(o.rules, 100).map(rec)) if (STR(r.id, 40) && STR(r.match, 60) && isCategory(r.category)) rules.push({ id: STR(r.id, 40), match: STR(r.match, 60), category: r.category });
  const manual: ManualTxn[] = [];
  for (const m of arr(o.manual, 2000).map(rec)) { const c = CUR(m.currency); if (STR(m.id, 40) && ISO(m.date) && STR(m.merchant, 80) && AMT(m.amount) && D(m.amount).gt(0) && c) manual.push({ id: STR(m.id, 40), date: m.date, merchant: STR(m.merchant, 80), amount: m.amount, currency: c, ...(isCategory(m.category) ? { category: m.category } : {}) }); }
  const splits: MoneyStore["splits"] = {};
  for (const [k, v] of Object.entries(rec(o.splits)).slice(0, 2000)) {
    const parts = arr(v, 50).map(rec).filter((p) => isCategory(p.category) && AMT(p.amount)).map((p) => ({ category: p.category as SplitPart["category"], amount: p.amount as string, ...(STR(p.person, 40) ? { person: STR(p.person, 40) } : {}) }));
    if (parts.length >= 2) splits[k.slice(0, 80)] = parts;
  }
  const cancellations: Cancellation[] = [];
  for (const c of arr(o.cancellations, 500).map(rec)) { const cur = CUR(c.currency); if (STR(c.id, 40) && STR(c.subKey, 120) && STR(c.name, 80) && AMT(c.amount) && cur && ["weekly", "monthly", "quarterly", "yearly"].includes(c.cadence as string) && ISO(c.cancelledOn) && typeof c.noticeDays === "number" && c.noticeDays >= 0 && c.noticeDays <= 120)
    cancellations.push({ id: STR(c.id, 40), subKey: STR(c.subKey, 120), name: STR(c.name, 80), ...(STR(c.vendorId, 60) ? { vendorId: STR(c.vendorId, 60) } : {}), amount: c.amount, currency: cur, cadence: c.cadence as Cancellation["cadence"], cancelledOn: c.cancelledOn, noticeDays: Math.floor(c.noticeDays) }); }
  const negotiations: Negotiation[] = [];
  for (const n of arr(o.negotiations, 500).map(rec)) { const cur = CUR(n.currency); if (STR(n.id, 40) && STR(n.vendor, 80) && NEG_CATEGORIES.some((c) => c.id === n.category) && AMT(n.oldMonthly) && AMT(n.newMonthly) && cur && ISO(n.at)) negotiations.push({ id: STR(n.id, 40), vendor: STR(n.vendor, 80), category: n.category as Negotiation["category"], currency: cur, oldMonthly: n.oldMonthly, newMonthly: n.newMonthly, at: n.at }); }
  const swept: Record<string, string> = {};
  for (const [k, v] of Object.entries(rec(o.swept)).slice(0, 5000)) if (AMT(v)) swept[k.slice(0, 140)] = v;
  return { accounts, payday, goals, budgets, rules, manual, splits, cancellations, dismissed: arr(o.dismissed, 2000).filter((x): x is string => typeof x === "string").map((x) => x.slice(0, 80)), negotiations, swept };
}

const listeners = new Set<() => void>();
let cache: MoneyStore = EMPTY_MONEY, loaded = false;
const parse = (json: string | null): MoneyStore => { try { return cleanMoney(JSON.parse(json ?? "null")); } catch { return EMPTY_MONEY; } };
const side = sideStore(KEY, (json) => { cache = parse(json); loaded = true; listeners.forEach((l) => l()); });
function load(): MoneyStore {
  if (!loaded && typeof localStorage !== "undefined") { loaded = true; cache = parse(side.read()); }
  return cache;
}
function save(next: MoneyStore) {
  cache = cleanMoney(next);
  side.write(JSON.stringify(cache)); // a refused write raises the save-status banner; the change still shows until reload
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const id = () => crypto.randomUUID();
export const useMoneyStore = () => useSyncExternalStore(subscribe, load, () => EMPTY_MONEY);
export const getMoneyState = (): MoneyStore => load();

export const moneyActions = {
  replace: (raw: unknown) => save(cleanMoney(raw)),
  addAccount: (a: Omit<Account, "id">) => save({ ...load(), accounts: [...load().accounts, { ...a, id: id() }] }),
  updateAccount: (accId: string, patch: Partial<Pick<Account, "spendable">>) => save({ ...load(), accounts: load().accounts.map((a) => (a.id === accId ? { ...a, ...patch } : a)) }),
  setBalance: (accId: string, balance: string) => save({ ...load(), accounts: load().accounts.map((a) => (a.id === accId ? { ...a, balance } : a)) }),
  removeAccount: (accId: string) => save({ ...load(), accounts: load().accounts.filter((a) => a.id !== accId) }),
  setPayday: (payday: Payday | null) => save({ ...load(), payday }),
  addGoal: (g: Omit<Goal, "id" | "saved"> & { saved?: string }) => save({ ...load(), goals: [...load().goals, { saved: "0.00", ...g, id: id() }] }),
  updateGoal: (goalId: string, patch: Partial<Pick<Goal, "name" | "target" | "setAside">>) => save({ ...load(), goals: load().goals.map((g) => (g.id === goalId ? { ...g, ...patch } : g)) }),
  removeGoal: (goalId: string) => save({ ...load(), goals: load().goals.filter((g) => g.id !== goalId) }),
  setBudget: (cat: keyof Budgets, limit: string | null) => { const { [cat]: _o, ...rest } = load().budgets; void _o; save({ ...load(), budgets: limit ? { ...rest, [cat]: limit } : rest }); },
  addRule: (r: Omit<Rule, "id">) => save({ ...load(), rules: [...load().rules, { ...r, id: id() }] }),
  removeRule: (ruleId: string) => save({ ...load(), rules: load().rules.filter((r) => r.id !== ruleId) }),
  addManual: (m: Omit<ManualTxn, "id">) => save({ ...load(), manual: [...load().manual, { ...m, id: id() }] }),
  removeManual: (mid: string) => { const { [mid]: _s, ...splits } = load().splits; void _s; save({ ...load(), manual: load().manual.filter((m) => m.id !== mid), splits }); },
  /** Returns the reason a split was refused, or null when it was saved. Passing null parts removes the split. */
  setSplit: (refId: string, total: string, parts: SplitPart[] | null): string | null => {
    const { [refId]: _o, ...rest } = load().splits; void _o;
    if (!parts) { save({ ...load(), splits: rest }); return null; }
    const err = validateSplit(total, parts.map((p) => ({ ...p, amount: str2(D(p.amount)) })));
    if (err) return err;
    save({ ...load(), splits: { ...rest, [refId]: parts.map((p) => ({ ...p, amount: str2(D(p.amount)) })) } });
    return null;
  },
  addCancellation: (c: Cancellation) => save({ ...load(), cancellations: [...load().cancellations.filter((x) => x.subKey !== c.subKey), c] }),
  removeCancellation: (cid: string) => save({ ...load(), cancellations: load().cancellations.filter((c) => c.id !== cid) }),
  dismissCharge: (chargeId: string) => save({ ...load(), dismissed: [...new Set([...load().dismissed, chargeId])] }),
  addNegotiation: (n: Omit<Negotiation, "id">) => save({ ...load(), negotiations: [...load().negotiations, { ...n, id: id() }] }),
  /** Moves what is left of one event into a goal. Returns the amount moved, or null when nothing could move. */
  sweep: (e: SweepEvent, goalId: string): string | null => {
    const r = applySweep(load().goals, load().swept, e, goalId);
    if (!r) return null;
    save({ ...load(), goals: r.goals, swept: r.swept });
    return r.moved;
  },
  newId: id,
};
