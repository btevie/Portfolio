import { describe, expect, it } from "vitest";
import { looksMedical } from "../medical";
import { parseText } from "./parsers";
import { confirmedOf } from "./types";

/** Reconstructed from the bug report for INV-2026-00412; the original bill text was not supplied. */
const head = `HARBORVIEW UTILITY & FIBER CO.
Account ref: HV-88213
Invoice Number: INV-2026-00412
Invoice Date: 2026-12-15
Service Period: 2026-12-01 to 2026-12-31
`;
const rows = `1. Fiber Broadband 1000Mbps   HKD 398.00
2. Static IP (1 address)   HKD 88.00
3. Wi-Fi 6 Router Rental   HKD 45.00
4. Loyalty Discount   CR 25.00
5. Service Outage Credit   -30.00
Total Amount Due   HKD 476.00`;
const symbols = `1) Fiber Broadband 1000Mbps HK$398.00
2) Static IP HK$88.00
3) Router Rental HK$45.00
4) Autopay CR HK$25.00
5) Outage Rebate -HK$30.00
Balance Due: HK$476.00`;
const read = (body: string) => parseText(head + body, "EUR", "text");

describe("HARBORVIEW INV-2026-00412", () => {
  it.each([["code prefix", rows], ["HK$ symbol", symbols], ["amounts on their own lines", rows.replace(/^(\d\..*?) {3}/gm, "$1\n")]])("reads every charge and credit (%s)", (_n, body) => {
    const r = read(body);
    expect(r.lines.map((l) => l.total)).toEqual(["398.00", "88.00", "45.00"]);
    expect(r.lines[0].description).toBe("Fiber Broadband 1000Mbps");
    expect(r).toMatchObject({ discounts: "55.00", total: "476.00", currency: "HKD", vendorName: "HARBORVIEW UTILITY & FIBER CO", number: "INV-2026-00412" });
    expect(r.medical).toBeUndefined();
    expect(r.notes?.join(" ")).not.toMatch(/USD/);
  });
  it("never takes the service-period start for a due date", () => {
    const r = read(rows);
    expect(r.dueDate).toBe("");
    expect(r.notes?.join(" ")).not.toMatch(/due date/i);
    expect(read(`Due Date: 2026-12-31\n${rows}`).dueDate).toBe("2026-12-31");
    expect(read(`Due Date: 2026-12-01\n${rows}`).notes?.join(" ")).toMatch(/before the invoice date/);
  });
  it("asks to confirm only fields that hold a value", () => {
    expect(confirmedOf(["dueDate", "total"], { dueDate: "", total: "476.00" })).toEqual(["total"]);
  });
  it("still tags real medical bills, including ones that mention internet", () => {
    expect(looksMedical("City Clinic", ["Consultation"])).toBe(true);
    expect(looksMedical("Acme", ["Patient physio session", "Hospital internet", "Fiber splint"])).toBe(true);
    expect(looksMedical("Harborview Fiber", ["Fiber broadband", "Router surgery-grade uptime, clinic tier"])).toBe(false);
  });
});
