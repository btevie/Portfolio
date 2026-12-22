import { describe, expect, it } from "vitest";
import { billDetail, buildMedicalRequest, deadlineState, emptyMedical, withDetected, insurerGap, needsChecks, nextStep, validateDeadline, validateMedicalPatch } from "./medical-tracking";
import { deadlinesCalendar } from "./calendar";
import { createSeedState } from "./data/seed";
import { parseStoredState } from "./data/validate-state";
import { auditAll, nextActions } from "./data/selectors";
import type { Invoice, MedicalBill } from "./types";

const inv = { vendorName: "City Clinic", number: "B-100", date: "2026-11-01", dueDate: "2026-12-01", total: "250.00", currency: "EUR" } as Pick<Invoice, "vendorName" | "number" | "date" | "dueDate" | "total" | "currency">;
const med = (over: Partial<MedicalBill> = {}): MedicalBill => ({ deadlines: [], ...over });

describe("itemised bill and insurer line comparison", () => {
  it("compares billed charges with the typed allowed amount to the exact cent", () => {
    const bill = { currency: "EUR", lineItems: [{ id: "l1", description: "Clinic visit", quantity: "1", unitPrice: "125.50", total: "125.50", kind: "item" }] } as Pick<Invoice, "lineItems" | "currency">;
    const result = compareStatementLines(bill, med({ eobLines: [{ id: "e1", label: "Clinic visit", patientOwes: "30.00", allowed: "100.25" }] }))!;
    expect(result.rows[0].allowedAmount).toBe("100.25");
    expect(result.rows[0].aboveAllowed).toBe("25.25");
    expect(result.rows[0].note).toMatch(/25.25 above the allowed amount/);
    expect(result.rows[0].note).toMatch(/does not account for payments or coverage/);
  });
  it("prompts about repeated facility fees without claiming they are wrong", () => {
    const notes = codeChecks({ lineItems: ["1", "2"].map((id) => ({ id, description: "Facility fee", quantity: "1", unitPrice: "80.00", total: "80.00", kind: "fee" as const })) });
    expect(notes.some((n) => /facility-related fee appears 2 times/.test(n.text))).toBe(true);
    expect(notes.find((n) => n.id.startsWith("facility-fee-"))?.text).toMatch(/can be correct/);
  });
});

describe("insurer statement gap", () => {
  it("flags a higher bill without calling it an error, and shows the arithmetic inputs", () => {
    const g = insurerGap(inv, med({ patientResponsibility: "100.00" }), "2026-11-28")!;
    expect(g.kind).toBe("bill_higher");
    expect(g.amount.toFixed(2)).toBe("150.00");
    expect(g.text).toMatch(/worth asking the provider to explain/);
    expect(g.text).toMatch(/Not confirmed/);
  });
  it("says a lower bill may be a payment or adjustment, and a match is a match", () => {
    expect(insurerGap(inv, med({ patientResponsibility: "300.00" }), "2026-11-28")!.text).toMatch(/payment or an adjustment/);
    expect(insurerGap(inv, med({ patientResponsibility: "250.00" }), "2026-11-28")!.kind).toBe("match");
    expect(insurerGap(inv, med(), "2026-11-28")).toBeNull();
  });
  it("warns when the statement is old", () => {
    const g = insurerGap(inv, med({ patientResponsibility: "250.00", statementDate: "2026-01-01" }), "2026-11-28")!;
    expect(g.stale).toBe(true);
    expect(g.text).toMatch(/days old/);
  });
});

describe("the check gate", () => {
  it("holds until both checks are ticked, or the person chooses to pay anyway", () => {
    expect(needsChecks(undefined)).toBe(false);
    expect(needsChecks(med())).toBe(true);
    expect(needsChecks(med({ itemisedReceivedOn: "2026-11-02" }))).toBe(true);
    expect(needsChecks(med({ itemisedReceivedOn: "2026-11-02", statementCheckedOn: "2026-11-03" }))).toBe(false);
    expect(needsChecks(med({ payAnywayOn: "2026-11-03" }))).toBe(false);
  });
  it("gives one next step from what has been recorded", () => {
    expect(nextStep(inv, med(), "2026-11-28").key).toBe("itemised");
    expect(nextStep(inv, med({ itemisedReceivedOn: "2026-11-02" }), "2026-11-28").key).toBe("statement");
    expect(nextStep(inv, med({ itemisedReceivedOn: "2026-11-02", statementCheckedOn: "2026-11-03" }), "2026-11-28").key).toBe("enter_figure");
    expect(nextStep(inv, med({ itemisedReceivedOn: "2026-11-02", statementCheckedOn: "2026-11-03", patientResponsibility: "100" }), "2026-11-28").key).toBe("ask_difference");
  });
});

describe("drafted requests", () => {
  it("leave the account reference to the person, never cite law, and say a hold is only a request", () => {
    const hold = buildMedicalRequest("hold", inv, med(), "Sam");
    expect(hold.message).toContain("[account number]");
    expect(hold.message).toMatch(/request, not a legal demand/);
    expect(hold.message).not.toMatch(/\b(act|statute|law|section|§)\b/i);
    expect(hold.notes.join(" ")).toMatch(/not a legal stay/);
    expect(hold.notes.join(" ")).toMatch(/does not stop the due date/);
    const item = buildMedicalRequest("itemised", inv, med({ forPerson: "Mum", patientResponsibility: "100.00" }), "", { includeStatementFigure: true });
    expect(item.message).toContain("[Your name]");
    expect(item.message).not.toContain("Mum"); // whose bill it is never goes into a draft
    expect(item.message).toMatch(/patient responsibility of/);
  });
});

describe("dates", () => {
  it("need a real date, a label and a source, and report overdue and upcoming correctly", () => {
    expect(validateDeadline({ date: "2026-02-30", label: "x", source: "y" })).toMatch(/valid date/);
    expect(validateDeadline({ date: "2026-12-01", label: "", source: "y" })).toMatch(/what the date is for/);
    expect(validateDeadline({ date: "2026-12-01", label: "Appeal ends", source: "" })).toMatch(/where this date came from/);
    expect(validateDeadline({ date: "2026-12-01", label: "Appeal ends", source: "letter of 3 Nov" })).toBeNull();
    const d = { id: "d1", date: "2026-12-01", label: "Appeal", source: "letter", addedOn: "2026-11-01" };
    expect(deadlineState(d, "2026-11-28").status).toBe("soon");
    expect(deadlineState(d, "2026-12-05").status).toBe("overdue");
    expect(deadlineState(d, "2026-10-01").status).toBe("later");
  });
  it("validates the statement figure and date", () => {
    expect(validateMedicalPatch({ patientResponsibility: "-5" }, "2026-11-28")).toBeTruthy();
    expect(validateMedicalPatch({ patientResponsibility: "abc" }, "2026-11-28")).toBeTruthy();
    expect(validateMedicalPatch({ statementDate: "2027-01-01" }, "2026-11-28")).toBeTruthy();
    expect(validateMedicalPatch({ patientResponsibility: "12.50", statementDate: "2026-11-01" }, "2026-11-28")).toBeNull();
  });
  it("calendar text escapes semicolons and commas", () => {
    const BS = String.fromCharCode(92);
    const ics = deadlinesCalendar([{ id: "d1", date: "2026-12-01", label: "Appeal; ends", source: "letter, dated 3 Nov", title: "Clinic B-1" }]);
    expect(ics).toContain(`Appeal${BS}; ends`);
    expect(ics).toContain(`letter${BS}, dated 3 Nov`);
  });
});

describe("saved data and the dashboard", () => {
  const base = createSeedState();
  const target = base.invoices.find((i) => !i.isCredit && i.paymentStatus === "unpaid")!;
  const withMedical = (m: MedicalBill) => ({ ...base, invoices: base.invoices.map((i) => (i.id === target.id ? { ...i, medical: true } : i)), medicalBills: { [target.id]: m } });
  it("round-trips, drops bad entries and orphans quietly", () => {
    const m = med({ itemisedReceivedOn: "2026-11-02", patientResponsibility: "100.00", deadlines: [{ id: "d1", date: "2026-12-01", label: "Appeal", source: "letter", addedOn: "2026-11-01" }] });
    const ok = parseStoredState(JSON.stringify(withMedical(m)))!;
    expect(ok.state.medicalBills?.[target.id]).toEqual(m);
    const bad = JSON.parse(JSON.stringify(withMedical(m)));
    bad.medicalBills[target.id].patientResponsibility = "-9";
    bad.medicalBills["no-such-invoice"] = med();
    const r = parseStoredState(JSON.stringify(bad))!;
    expect(r.state.medicalBills?.[target.id]).toBeUndefined();
    expect(r.dropped).toBe(1); // the bad entry counts, the orphan does not
    expect(parseStoredState(JSON.stringify(base))!.state.medicalBills).toBeUndefined();
  });
  it("shows an unchecked medical bill and a passed date in the ranked list, once each", () => {
    const s = withMedical(med({ deadlines: [{ id: "d1", date: "2000-01-01", label: "Appeal window ends", source: "letter of 3 Nov", addedOn: "1999-12-01" }] }));
    const list = nextActions(s, auditAll(s));
    expect(list.filter((a) => a.id === `inv:${target.id}`)).toHaveLength(1);
    const d = list.find((a) => a.id === `med:${target.id}:d1`)!;
    expect(d.urgency).toBe("overdue");
    expect(d.reason).toMatch(/Source you gave: letter of 3 Nov/);
  });
});

import { codeChecks, compareStatementLines, lineCode, planQuestions, validateEobLine, validatePlan, visitKey, visitSummary } from "./medical-tracking";

const line = (id: string, description: string, total: string) => ({ id, description, quantity: "1", unitPrice: total, total, kind: "item" as const });

describe("statement lines", () => {
  const bill = { currency: "EUR", lineItems: [line("a", "80053 Metabolic panel", "60.00"), line("b", "Consultation", "100.00"), line("c", "Lab handling 99999", "15.00")] };
  it("pairs by code or exact description, never guesses, and shows unpaired lines", () => {
    const m = med({ eobLines: [{ id: "e1", label: "Blood panel", code: "80053", patientOwes: "40.00" }, { id: "e2", label: "Consultation", patientOwes: "100.00" }, { id: "e3", label: "Mystery", patientOwes: "5.00" }] });
    const c = compareStatementLines(bill, m)!;
    expect(c.rows.map((r) => r.kind)).toEqual(["paired", "paired", "bill_only", "statement_only"]);
    expect(c.rows[0].difference).toBe("20.00");
    expect(c.rows[0].note).toMatch(/Worth asking/);
    expect(c.rows[1].note).toBe("Matches.");
    expect(c.statementTotal).toBe("145.00");
    expect(c.billLinesTotal).toBe("175.00");
    expect(c.unpaired).toBe(2);
    expect(compareStatementLines(bill, med())).toBeNull();
  });
  it("validates what the user types", () => {
    expect(validateEobLine({ label: "", patientOwes: "1" })).toBeTruthy();
    expect(validateEobLine({ label: "x", code: "no way", patientOwes: "1" })).toBeTruthy();
    expect(validateEobLine({ label: "x", patientOwes: "-1" })).toBeTruthy();
    expect(validateEobLine({ label: "x", code: "80053", patientOwes: "0" })).toBeNull();
  });
});

describe("billing code prompts", () => {
  it("finds codes in line text", () => {
    expect(lineCode("80053 Metabolic panel")).toBe("80053");
    expect(lineCode("Visit (99213)")).toBe("99213");
    expect(lineCode("J1745 infusion")).toBe("J1745");
    expect(lineCode("Room 12345678")).toBeNull();
    expect(lineCode("Invoice 2026")).toBeNull();
  });
  it("asks about a panel billed with its own tests, a repeated code and two office visits, without saying the bill is wrong", () => {
    const notes = codeChecks({ lineItems: [line("1", "80053 CMP", "50"), line("2", "82947 Glucose", "10"), line("3", "99213 Visit", "90"), line("4", "99214 Visit", "120"), line("5", "36415 Draw", "5"), line("6", "36415 Draw", "5")] });
    const text = notes.map((n) => n.text).join(" ");
    expect(notes.map((n) => n.id).sort()).toEqual(["panel-80053", "repeat-36415", "two-visits"]);
    expect(text).toMatch(/Worth asking/);
    expect(text).not.toMatch(/illegal|fraud|overcharg|wrong/i);
    expect(codeChecks({ lineItems: [line("1", "Consultation", "50")] })).toEqual([]);
  });
});

describe("plan figures", () => {
  const plan = { year: 2026, currency: "EUR", deductible: "500.00", deductibleMet: "500.00", outOfPocketMax: "2000.00", outOfPocketMet: "1900.00", asOf: "2026-11-01" };
  it("asks when a bill is above what is left of the out-of-pocket maximum, and when a met deductible is applied again", () => {
    const q = planQuestions({ total: "250.00", currency: "EUR" }, med(), plan, "2026-11-28");
    expect(q.join(" ")).toMatch(/100\.00 left/);
    expect(q.join(" ")).toMatch(/deductible is already met/);
    expect(planQuestions({ total: "50.00", currency: "EUR" }, med(), { ...plan, deductibleMet: "0" }, "2026-11-28")).toEqual([]);
  });
  it("does not compare figures in another currency and flags old figures", () => {
    expect(planQuestions({ total: "250.00", currency: "USD" }, med(), plan, "2026-11-28").join(" ")).toMatch(/not compared/);
    expect(planQuestions({ total: "250.00", currency: "EUR" }, med(), { ...plan, asOf: "2026-01-01" }, "2026-11-28").join(" ")).toMatch(/more than 90 days old/);
    expect(validatePlan({ year: 1999 })).toBeTruthy();
    expect(validatePlan({ deductible: "-5" })).toBeTruthy();
  });
});

describe("visits", () => {
  const b = (total: string, pr?: string) => ({ inv: { total, currency: "EUR" }, med: med(pr ? { patientResponsibility: pr } : {}) });
  it("groups labels ignoring case and spacing", () => expect(visitKey("  Hospital   Stay, Nov 2026 ")).toBe(visitKey("hospital stay nov 2026")));
  it("compares the bills together with one statement figure, or with per-bill figures when every bill has one", () => {
    const one = visitSummary("Stay", [b("300"), b("200")], { label: "Stay", patientResponsibility: "400.00" })!;
    expect(one.gap!.toFixed(2)).toBe("100.00");
    expect(one.text).toMatch(/Worth asking/);
    const per = visitSummary("Stay", [b("300", "300"), b("200", "150")], undefined)!;
    expect(per.gap!.toFixed(2)).toBe("50.00");
    expect(visitSummary("Stay", [b("300", "300"), b("200")], undefined)!.gap).toBeNull();
    expect(visitSummary("Stay", [b("100"), { inv: { total: "100", currency: "USD" }, med: med() }], undefined)!.text).toMatch(/another currency/);
  });
});

describe("itemised ticked from the bill's own lines", () => {
  const line = (description: string) => ({ id: description, description, quantity: "1", unitPrice: "26.64", total: "26.64", kind: "item" as const });
  const bill = (lines: string[]) => ({ vendorName: "Tandartspraktijk De Linde", currency: "EUR" as const, date: "2026-11-04", extraction: "manual" as never, lineItems: lines.map(line) });
  it("ticks two named services, but not a bare total, and notes missing codes", () => {
    const two = bill(["Periodiek mondonderzoek", "Rontgenfoto"]);
    expect(withDetected(two, emptyMedical())).toMatchObject({ itemisedReceivedOn: "2026-11-04", itemisedDetected: true });
    expect(billDetail(two).codes).toBe(false);
    expect(billDetail(bill(["C002 Periodiek mondonderzoek"]))).toMatchObject({ itemised: true, codes: true });
    expect(withDetected(bill(["Totaal te betalen"]), emptyMedical()).itemisedReceivedOn).toBeUndefined();
    expect(billDetail({ ...bill(["MRI scan of vertebra A12"]), vendorName: "City Hospital" }).itemised).toBe(false);
  });
  it("stays unticked once the person unticks it", () => {
    expect(withDetected(bill(["Periodiek mondonderzoek", "Rontgenfoto"]), { ...emptyMedical(), itemisedNotReceived: true }).itemisedReceivedOn).toBeUndefined();
  });
});
