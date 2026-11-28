import { describe, expect, it } from "vitest";
import { bodyFor, escalationFor } from "./escalation";
import { debitIncreases, parseBankCsv } from "./direct-debit";
import type { RecoveryRecord } from "./types";

const rec = (events: RecoveryRecord["events"], status: RecoveryRecord["status"] = "disputed"): RecoveryRecord => ({ id: "r", vendorId: "v", vendorName: "Ziggo", title: "Admin fee", amount: "11.50", currency: "EUR", status, notes: "", createdAt: "2026-01-01", updatedAt: "2026-01-01", events });
const sent = { id: "e", at: "2026-01-01T10:00:00Z", kind: "disputed" as const, text: "sent", date: "2026-01-01" };

describe("escalation ladder", () => {
  it("waits before day 14", () => expect(escalationFor(rec([sent]), "2026-01-10")?.stage).toBe("wait"));
  it("offers an ingebrekestelling at day 14 with no reply", () => { const e = escalationFor(rec([sent]), "2026-01-15"); expect(e?.stage).toBe("ingebrekestelling"); expect(e?.letter?.body).toContain("11.50"); });
  it("does not push a notice when the vendor replied", () => expect(escalationFor(rec([sent, { id: "x", at: "2026-01-05T10:00:00Z", kind: "vendor_response", text: "no", date: "2026-01-05" }]), "2026-01-16")?.stage).toBe("wait"));
  it("points to an external body at day 28", () => expect(escalationFor(rec([sent]), "2026-01-30")?.stage).toBe("external"));
  it("does not escalate once a refund is promised", () => expect(escalationFor(rec([sent], "credit_issued"), "2026-02-20")?.stage).toBe("wait"));
  it("is silent without a recorded contact, and closed when recovered", () => { expect(escalationFor(rec([]), "2026-01-30")).toBeNull(); expect(escalationFor(rec([sent], "recovered"), "2026-01-30")?.stage).toBe("closed"); });
  it("maps sectors to bodies", () => { expect(bodyFor("Vattenfall").name).toMatch(/Energie/); expect(bodyFor("CZ zorgverzekering").name).toMatch(/SKGZ/); expect(bodyFor("Unknown BV").name).toMatch(/ConsuWijzer/); });
});

describe("direct debit watch", () => {
  const csv = "Datum;Naam / Omschrijving;Rekening;Af Bij;Bedrag (EUR)\n20260101;Ziggo;NL00;Af;\"50,00\"\n20260201;Ziggo;NL00;Af;\"61,50\"\n20260201;Salary;NL00;Bij;\"2.000,00\"";
  it("parses ING-style CSV, keeping only debits", () => { const r = parseBankCsv(csv); expect(r).toHaveLength(2); expect(r[1]).toMatchObject({ date: "2026-02-01", amount: "61.50" }); });
  it("flags an increase with the 8-week refund deadline", () => { const a = debitIncreases(parseBankCsv(csv), "2026-02-10"); expect(a[0]).toMatchObject({ increase: "11.50", refundBy: "2026-03-29", daysLeft: 47, urgent: false }); });
  it("ignores flat debits and expired windows", () => { expect(debitIncreases([{ date: "2026-01-01", counterparty: "A", amount: "10" }, { date: "2026-02-01", counterparty: "A", amount: "10" }], "2026-02-02")).toEqual([]); expect(debitIncreases(parseBankCsv(csv), "2026-06-01")).toEqual([]); });
});
