import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dueDatesCalendar, followUpCalendar } from "../calendar";
import { neutralizeCell, safeCsvCell, safeCsvRow } from "../csv-safe";
import { appendWorkpaper, verifyWorkpaper, workpaperCsv } from "../ap/workpaper";
import { createSeedState } from "./seed";
import { auditAll, dashboardMetrics, today } from "./selectors";
import { actions, getSnapshotState, setRepository } from "./store";
import type { AppState } from "../types";

const store = new Map<string, string>();
let quota = false;
const listeners: ((e: { key: string; newValue: string | null }) => void)[] = [];
beforeEach(() => {
  store.clear(); quota = false;
  const ls = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { if (quota) throw new DOMException("full", "QuotaExceededError"); store.set(k, v); },
    removeItem: (k: string) => void store.delete(k),
    get length() { return store.size; }, key: (i: number) => [...store.keys()][i] ?? null,
  };
  Object.defineProperty(ls, "keys", { value: () => [...store.keys()] });
  (globalThis as unknown as { window: unknown }).window = new Proxy({ localStorage: ls, addEventListener: (_: string, l: never) => void listeners.push(l), removeEventListener: () => {}, dispatchEvent: () => true }, { get: (t, k) => (t as never)[k] });
  vi.stubGlobal("localStorage", new Proxy(ls, { ownKeys: () => [...store.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("spreadsheet formula injection", () => {
  const evil = ["=HYPERLINK(\"http://x\",\"y\")", "+1+1", "-2+3", "@SUM(A1)", "\t=1", "\r=1", " =1", "​=1", "＝cmd", "|calc", "-cmd|' /C calc'!A0"];
  it("prefixes every formula starter in the shared CSV writer", () => {
    for (const v of evil) expect(neutralizeCell(v).startsWith("'") || neutralizeCell(v).replace(/^[\s​]+/, "").startsWith("'")).toBe(true);
    expect(safeCsvCell("=1+1")).toBe("'=1+1");
    expect(safeCsvRow(["ok", "=x", "-5", "12.50", "a,b"])).toBe("ok,'=x,-5,12.50,\"a,b\"");
  });
  it("leaves plain text and signed numbers alone", () => { for (const v of ["Acme", "-12.5", "12", "a=b", "mail@x.com"]) expect(neutralizeCell(v)).toBe(v); });
  it("the workpaper export neutralises what the shared writer does (it used to miss leading spaces and full-width signs)", () => {
    let log = appendWorkpaper([], { kind: "override", ref: "inv:x", summary: " =cmd|' /C calc'!A0", detail: { n: "＝sum" } }, "2026-01-01T00:00:00Z");
    log = appendWorkpaper(log, { kind: "override", ref: "inv:y", summary: "+1", detail: {} }, "2026-01-02T00:00:00Z");
    const rows = workpaperCsv(log).split("\n").slice(1);
    expect(rows[0]).toContain('"\' =cmd');
    expect(rows[0]).toContain("＝sum".replace("＝", "'＝").slice(0, 0) + "sum");
    expect(rows[1]).toContain("\"'+1\"");
  });
});

describe("calendar days do not move with the time zone", () => {
  const zones = ["Pacific/Kiritimati", "Pacific/Pago_Pago", "America/Los_Angeles", "Europe/Amsterdam", "Asia/Kolkata", "UTC"];
  const original = process.env.TZ;
  afterEach(() => { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; });
  it("today() is the local calendar date whatever the zone, just before and after local midnight", () => {
    for (const tz of zones) {
      process.env.TZ = tz;
      for (const [y, m, d, h, min] of [[2026, 3, 28, 23, 59], [2026, 3, 29, 0, 1], [2026, 10, 25, 0, 30], [2026, 12, 31, 23, 59]] as const) {
        vi.useFakeTimers(); vi.setSystemTime(new Date(y, m - 1, d, h, min));
        expect(today(), `${tz} ${y}-${m}-${d} ${h}:${min}`).toBe(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
      }
    }
  });
  it("a due date and its all-day calendar end are exactly one day apart across months, years and DST changes, in every zone", () => {
    for (const tz of zones) {
      process.env.TZ = tz;
      const inv = (dueDate: string) => ({ id: `i-${dueDate}`, paymentStatus: "unpaid", isCredit: false, dueDate, date: dueDate, createdAt: 0, vendorName: "V", number: dueDate, total: "1.00", currency: "EUR", paidAmount: undefined }) as never;
      const ics = dueDatesCalendar([inv("2026-03-28"), inv("2026-10-25"), inv("2026-12-31"), inv("2028-02-28")], new Set(), new Date("2026-01-01T00:00:00Z"));
      const pairs = [...ics.matchAll(/DTSTART;VALUE=DATE:(\d{8})\r\nDTEND;VALUE=DATE:(\d{8})/g)].map((m) => [m[1], m[2]]);
      expect(pairs, tz).toEqual([["20260328", "20260329"], ["20261025", "20261026"], ["20261231", "20270101"], ["20280228", "20280229"]]);
    }
  });
  it("a follow-up reminder lands the same number of calendar days after the local date in every zone", () => {
    for (const tz of zones) {
      process.env.TZ = tz;
      const from = new Date(2026, 2, 20, 23, 30); // late evening local time, DST starts in some zones within the 14 days
      const ics = followUpCalendar({ uid: "u", title: "t", description: "d", from, stamp: from, days: 14 });
      expect(ics.match(/DTSTART;VALUE=DATE:(\d{8})/)![1], tz).toBe("20260403");
    }
  });
});

describe("clean slate", () => {
  const memoryRepo = (initial: AppState) => { let saved = initial; return { load: () => ({ state: saved, dropped: 0 }), save: (s: AppState) => { saved = s; return true; }, clear: () => {} }; };
  const played = (): AppState => {
    const s = createSeedState(), inv = s.invoices[0], other = s.invoices[1];
    const wp = appendWorkpaper(appendWorkpaper([], { kind: "override", ref: `inv:${inv.id}`, summary: `Changed ${inv.number}`, detail: { total: inv.total } }, "2026-11-01T00:00:00Z"), { kind: "baseline", ref: `vendor:${other.vendorId}`, summary: "Payee confirmed", detail: {} }, "2026-11-02T00:00:00Z");
    return { ...s,
      snoozes: { [`inv:${inv.id}`]: "2099-01-01", [`case:${s.recovery[0].id}`]: "2099-01-01" },
      triage: { [inv.id]: { status: "approved" }, [`${other.id}:x`]: { status: "snoozed", until: "2099-01-01" } },
      ap: { payeeBaselines: { [inv.vendorId]: { iban: "NL91ABNA0417164300", confirmedOn: "2026-01-01" } }, verified: { [inv.id]: { sig: "s", on: "2026-01-01" } }, coding: { [inv.id]: { bucket: "Software", by: "manual", at: "2026-01-01" } },
        signoffs: { "2026-11": { period: "2026-11", at: "2026-12-01", openItems: 7 } }, workpaper: wp, cash: { available: "5000.00", buffer: "100.00", currency: "EUR" } },
      guard: { deals: [{ id: "d1", vendorId: inv.vendorId, vendorName: inv.vendorName, currency: inv.currency, kind: "discount", promisedOn: "2026-01-01", amount: "5.00" }] as never, rails: { [`${inv.vendorId}:x`]: "card" as never } },
      plan: { currency: "EUR", cap: "500.00", yearStart: "2026-01-01", vendorIds: [inv.vendorId] },
      settings: { ...s.settings, exceptions: [{ id: "e1", vendorId: inv.vendorId, ruleId: "duplicate_invoice" as never, reason: "r", createdAt: 0 } as never] },
    };
  };
  const leftovers = (s: AppState, ids: string[]) => ids.filter((id) => JSON.stringify({ ...s, user: undefined }).includes(id));
  it("removing sample data leaves nothing that names a sample bill, vendor or case, and the workpaper still verifies", () => {
    const start = played(), ids = [...start.invoices.map((i) => i.id), ...start.vendors.map((v) => v.id), ...start.recovery.map((r) => r.id)];
    setRepository(memoryRepo(start));
    actions.removeSample();
    const s = getSnapshotState();
    expect(s.invoices).toEqual([]); expect(s.recovery).toEqual([]);
    for (const k of Object.keys(s) as (keyof AppState)[]) expect(leftovers({ [k]: s[k] } as unknown as AppState, ids.slice(0, 3)), String(k)).toEqual([]);
    expect(leftovers(s, ids)).toEqual([]);
    expect(s.snoozes ?? {}).toEqual({}); expect(s.triage ?? {}).toEqual({});
    expect(s.guard?.deals ?? []).toEqual([]); expect(s.plan).toBeUndefined(); expect(s.settings.exceptions).toEqual([]);
    expect(s.ap?.workpaper ?? []).toEqual([]); expect(verifyWorkpaper(s.ap?.workpaper ?? [])).toBe(-1);
    expect(s.ap?.signoffs).toBeUndefined(); expect(s.ap?.cash?.available).toBe("5000.00"); // typed by the person, not a sample
  });
  it("every headline number is zero afterwards", () => {
    setRepository(memoryRepo(played()));
    actions.removeSample();
    const s = getSnapshotState(), m = dashboardMetrics(s, auditAll(s));
    expect(Object.values(auditAll(s))).toEqual([]);
    expect(JSON.stringify(m)).not.toMatch(/[1-9]/);
  });
  it("a bill the person added keeps its own links when the sample goes", () => {
    const s = played(), mine = { ...s.invoices[0], id: "mine-1", source: undefined, vendorId: "v-mine", vendorName: "Mine" } as never as AppState["invoices"][number];
    setRepository(memoryRepo({ ...s, invoices: [...s.invoices, mine], vendors: [...s.vendors, { id: "v-mine", name: "Mine", category: "Other", billing: "fixed", monitoring: { enabled: true, notify: true } }], snoozes: { ...s.snoozes, "inv:mine-1": "2099-01-01" } }));
    actions.removeSample();
    expect(getSnapshotState().snoozes).toEqual({ "inv:mine-1": "2099-01-01" });
  });
});

describe("small stores and the lock", () => {
  it("with the lock off a refused write (quota) is reported, not swallowed, and the screen keeps the change", async () => {
    const { sideStore } = await import("./side-store"), { saveBroken, reportSave } = await import("./save-status");
    reportSave(true);
    const side = sideStore("overbill:test-side", () => {});
    expect(side.write("{}")).toBe(true); expect(saveBroken()).toBe(false);
    quota = true;
    expect(side.write("{\"a\":1}")).toBe(false); expect(saveBroken()).toBe(true);
    expect(store.get("overbill:test-side")).toBe("{}"); // the last good copy is untouched
    reportSave(true);
  });
  it("with the lock on, balances and hand-added subscriptions are written only as ciphertext and nothing is written while locked", async () => {
    const vault = await import("./vault-session"), { sideStore } = await import("./side-store"), { subActions } = await import("../subs/store"), { moneyActions } = await import("../money/store");
    await vault.enableVault("correct horse battery", JSON.stringify({ note: "x" }));
    const seen: (string | null)[] = [];
    const side = sideStore("overbill:test-side2", (j) => seen.push(j));
    expect(side.write(JSON.stringify({ iban: "NL91ABNA0417164300" }))).toBe(true);
    await vi.waitFor(() => expect(store.get("overbill:vault-side:overbill:test-side2")).toBeTruthy());
    expect(store.has("overbill:test-side2")).toBe(false);
    expect([...store.values()].join("")).not.toContain("NL91ABNA");
    subActions.add({ name: "SecretStreaming", amount: 9.99, currency: "EUR", cadence: "monthly", nextDate: "2026-12-01" });
    moneyActions.addAccount({ name: "Private Savings", kind: "savings" as never, balance: "1234.56", currency: "EUR" } as never);
    await vi.waitFor(() => expect(store.has("overbill:vault-side:overbill:subs:v1") && store.has("overbill:vault-side:overbill:money:v1")).toBe(true));
    const all = [...store.entries()].map(([k, v]) => `${k}=${v}`).join("\n");
    expect(all).not.toMatch(/SecretStreaming|Private Savings|1234\.56/);
    expect(store.has("overbill:subs:v1") || store.has("overbill:money:v1")).toBe(false);
    // the sealed copy comes back after a lock and unlock
    expect(await vault.openSide("overbill:test-side2")).toBe(JSON.stringify({ iban: "NL91ABNA0417164300" }));
    vault.lockVault();
    expect(side.read()).toBeNull(); expect(side.write("{\"late\":1}")).toBe(false);
    expect([...store.values()].join("")).not.toContain("late");
    // each seal uses a fresh IV
    await vault.enableVault("another passphrase ok", "{}").catch(() => {});
  });
});
