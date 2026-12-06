import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actions, flushSave, getSnapshotState, setRepository } from "./data/store";
import { localRepository, type Repository } from "./data/repository";
import { createFixture, STRESS_BILLS } from "./data/fixtures";
import { parseStoredState } from "./data/validate-state";
import { migrate, SCHEMA_VERSION } from "./data/snapshot";
import { auditAll, openFindings, today } from "./data/selectors";
import { buildDigest, takeVisit } from "./digest";
import { creditPosition } from "./credits";
import { caseFigures } from "./recovery";
import { exportCsv, exportJson } from "./filtered-export";
import { buildManifest, findingsCsv, verifyManifest } from "./export-pack";
import { findDuplicatePayments, parseStatement } from "./payments/match";

const day = today();
let saved = "";
const memory: Repository = { load: () => ({ state: createFixture("sample", day), dropped: 0 }), save: (s) => { saved = JSON.stringify(s); return true; }, clear: () => {} };

describe("fixtures", () => {
  it.each(["sample", "stress"] as const)("%s reloads with nothing dropped", (id) => {
    const s = createFixture(id, day);
    const back = parseStoredState(JSON.stringify(s));
    expect(back?.dropped).toBe(0);
    expect(back?.state.invoices).toHaveLength(s.invoices.length);
    expect(new Set(s.invoices.map((i) => i.currency)).size).toBeGreaterThanOrEqual(3);
  });
  it("stress is large", () => expect(createFixture("stress", day).invoices.length).toBeGreaterThan(STRESS_BILLS));
});

describe("partly filled saves", () => {
  const full = createFixture("sample", day);
  it("fills what is absent and keeps every bill", () => {
    const old = { version: 1, invoices: full.invoices, settings: { currency: "USD" } };
    const back = parseStoredState(migrate(JSON.stringify(old), 1));
    expect(back?.state.invoices).toHaveLength(full.invoices.length);
    expect(back?.state.settings.currency).toBe("USD");
    expect(back?.dropped).toBe(0);
  });
  it("keeps settings that were saved partly", () => {
    const back = parseStoredState(JSON.stringify({ ...full, settings: { ...full.settings, defaults: { dateFormat: "dmy" }, thresholds: { high: 40 } } }));
    expect(back?.state.settings.defaults).toMatchObject({ dateFormat: "dmy", paymentTermsDays: 30 });
    expect(back?.state.settings.thresholds.high).toBe(40);
  });
  it("is safe to repeat and never invents a save", () => {
    const once = migrate(JSON.stringify(full), 1);
    expect(migrate(once, 2)).toBe(once);
    expect(migrate(once, SCHEMA_VERSION)).toBe(once);
    expect(parseStoredState('{"version":1}')).toBeNull();
    expect(parseStoredState('{"version":1,"invoices":[],"vendors":"broken"}')).toBeNull();
  });
});

describe("journey: audit, dispute, matching, export", () => {
  beforeAll(() => setRepository(memory));
  afterAll(() => setRepository(localRepository));

  it("runs end to end", async () => {
    const audits = auditAll(getSnapshotState());
    const flagged = getSnapshotState().invoices.find((i) => openFindings(getSnapshotState(), { [i.id]: audits[i.id] }).length && !getSnapshotState().recovery.some((r) => r.invoiceId === i.id))!;
    expect(flagged).toBeDefined();

    const rec = actions.addRecovery({ vendorId: flagged.vendorId, vendorName: flagged.vendorName, invoiceId: flagged.id, title: "Journey case", amount: "50.00", currency: flagged.currency, notes: "" });
    expect(actions.recordRecoveryEvent(rec.id, { kind: "contacted", date: day, text: "Asked" })).toBeNull();
    expect(actions.recordRecoveryEvent(rec.id, { kind: "promise", amount: "30.00" })).toBeNull();
    expect(actions.recordRecoveryEvent(rec.id, { kind: "received", date: day, amount: "10.00" })).toBeNull();
    expect(actions.recordRecoveryEvent(rec.id, { kind: "received", date: day, amount: "999.00" })).toMatch(/more than/);
    expect(caseFigures(getSnapshotState().recovery.find((r) => r.id === rec.id)!).received.toFixed(2)).toBe("10.00");

    expect(actions.linkCredit("fx-credit", "fx-refund").ok).toBe(true);
    expect(actions.recordCreditSettlement("fx-credit", { kind: "refunded", amount: "15.00", date: day, reference: "R-1", confirmed: true }).ok).toBe(true);
    const s = getSnapshotState();
    expect(creditPosition(s, s.invoices.find((i) => i.id === "fx-credit")!).remaining.toFixed(2)).toBe("25.00");

    const paid = s.invoices.find((i) => i.id === "fx-usd")!;
    const statement = parseStatement(`Date,Description,Amount\n${day},${paid.vendorName} ${paid.number},-${paid.total}\n${day},${paid.vendorName} ${paid.number},-${paid.total}\n`, { convention: "negative-out" });
    expect(findDuplicatePayments(statement.txs, s.invoices)).toHaveLength(1);

    expect(exportCsv(s, { dispute: "any" }).text).toContain("FX-usd".replace("usd", "late"));
    expect(JSON.parse(exportJson(s, { dispute: "all" }).text).kind).toBe("overbill-filtered-export");
    const pack = findingsCsv(s, auditAll(s));
    expect(await verifyManifest(pack.csv, await buildManifest(pack.csv, pack.rows))).toBe(true);

    flushSave();
    expect(parseStoredState(saved)?.dropped).toBe(0);
  });
});

describe("since last visit", () => {
  const s = createFixture("sample", day);
  it("lists overdue follow-ups, recent resolutions and upcoming bills", () => {
    const d = buildDigest(s, null, day);
    expect(d.overdue.map((r) => r.id)).toContain("fx-case-overdue");
    expect(d.resolved.map((r) => r.id)).toContain("fx-case-part-refund");
    expect(d.upcoming.map((i) => i.id)).toEqual(expect.arrayContaining(["fx-usd", "fx-gbp"]));
    expect(d.upcoming.map((i) => i.id)).not.toContain("fx-late");
    expect(buildDigest(s, day, day).resolved.map((r) => r.id)).not.toContain("fx-case-part-refund");
  });
  it("remembers the previous visit once per session", () => {
    const mk = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
    const lasting = mk(), session = mk();
    expect(takeVisit("2026-01-01", lasting, session)).toBeNull();
    expect(takeVisit("2026-01-02", lasting, mk())).toBe("2026-01-01");
    expect(takeVisit("2026-01-03", lasting, session)).toBeNull();
  });
});
