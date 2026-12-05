import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll } from "./data/selectors";
import { parseStoredState } from "./data/validate-state";
import { buildDossier } from "./dossier";
import { askLedger } from "./ledger-ask";
import { buildClaim, noticePlan, outageCredit } from "./playbook";
import { alerts, brokerFeesSaved, calendarEvents, splitShare, subscriptions } from "./subs";

const today = "2026-12-05";
describe("subscriptions", () => {
  const s = createSeedState();
  const id = subscriptions(s, today)[0].vendorId;
  it("projects bills, fires alerts in the tightest window and survives a save", () => {
    const state = { ...s, subscriptions: { alertDays: [7, 3, 1], vendors: { [id]: { trialEnds: "2026-12-07" } } } };
    expect(calendarEvents(state, today, 90).filter((e) => e.kind === "bill").length).toBeGreaterThan(0);
    expect(alerts(state, today).find((a) => a.kind === "trial_ends")).toMatchObject({ daysAway: 2, window: 3 });
    expect(parseStoredState(JSON.stringify({ ...state, shares: { [s.invoices[0].id]: 40 } }))!.state).toMatchObject({ subscriptions: state.subscriptions, shares: { [s.invoices[0].id]: 40 } });
  });
  it("stops calling a charge a zombie once reviewed", () => {
    const z = subscriptions(s, today).find((x) => x.zombie)!;
    expect(z).toBeDefined();
    expect(subscriptions({ ...s, subscriptions: { alertDays: [], vendors: { [z.vendorId]: { reviewedOn: today } } } }, today).find((x) => x.vendorId === z.vendorId)!.zombie).toBe(false);
  });
  it("keeps cents exact", () => {
    expect(splitShare("10.01", 50)).toEqual({ personal: "5.00", shared: "5.01" });
    for (const b of brokerFeesSaved(s.recovery)) expect(Number(b.low)).toBeCloseTo(Number(b.kept) * 0.3, 1);
  });
});
describe("playbook, ask and dossier", () => {
  it("calculates notice and claims", () => {
    expect(noticePlan("2027-01-31", 30, today)).toMatchObject({ sendBy: "2026-12-30", late: false });
    expect(outageCredit("60.00", "36")).toBe("3.00");
    expect(buildClaim({ kind: "price_adjustment", company: "A", sender: "", currency: "EUR", today, paid: "10", now: "12" })).toHaveProperty("error");
  });
  it("answers with citations and writes a dossier", () => {
    const s = createSeedState(), audits = auditAll(s);
    expect(askLedger("open disputes", s, audits, today).citations[0].href).toContain("/disputes?case=");
    expect(askLedger("how much did I spend on Orbit this year", s, audits, today).text).toContain("Orbit Workspace");
    expect(askLedger("sing a song", s, audits, today).citations).toEqual([]);
    const text = buildDossier(s.recovery[0], s, audits, "sepa", today);
    expect(text).toContain("CHRONOLOGY");
    expect(text).toContain("Outstanding:");
  });
});
