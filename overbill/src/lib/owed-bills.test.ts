import { describe, expect, it } from "vitest";
import { closeChecklist } from "./ap/period-close";
import { createSeedState } from "./data/seed";
import { auditAll, owedBills, pastDueCount } from "./data/selectors";
import { cashFlow } from "./insights";

const AS_OF = "2026-12-15";
const copiesOf = (s: ReturnType<typeof createSeedState>) => s.invoices.filter((i) => i.number === "OW-2211");

describe("a re-sent copy is one bill", () => {
  it("is owed once", () => {
    const s = createSeedState();
    expect(copiesOf(s)).toHaveLength(2);
    const owed = owedBills(s.invoices, s.decisions).filter((o) => o.bill.number === "OW-2211");
    expect(owed).toHaveLength(1);
    expect(owed[0].ids).toHaveLength(2);
  });
  it("is not owed once any copy is paid", () => {
    const s = createSeedState();
    copiesOf(s)[0].paymentStatus = "paid";
    expect(owedBills(s.invoices, s.decisions).some((o) => o.bill.number === "OW-2211")).toBe(false);
  });
  it("splits again when the duplicate finding is dismissed", () => {
    const s = createSeedState();
    const f = Object.values(auditAll(s)).flatMap((a) => a.findings).find((x) => x.ruleId === "duplicate_invoice")!;
    s.decisions[f.id] = "dismissed";
    expect(owedBills(s.invoices, s.decisions).filter((o) => o.bill.number === "OW-2211")).toHaveLength(2);
  });
  it("gives overdue count, month close and cash flow the same figure", () => {
    const s = createSeedState();
    const n = pastDueCount(s, AS_OF);
    expect(closeChecklist(s, auditAll(s), "2026-12", AS_OF).items.find((i) => i.id === "overdue")!.count).toBe(n);
    expect(cashFlow(s.invoices, AS_OF).flatMap((c) => c.buckets).filter((b) => b.bucket === "overdue").flatMap((b) => b.invoices)).toHaveLength(n);
  });
});
