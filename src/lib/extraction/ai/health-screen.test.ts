import { describe, expect, it } from "vitest";
import { looksHealthRelated } from "./health-screen";

describe("looksHealthRelated", () => {
  it("refuses health wording", () => {
    for (const t of ["Dentist invoice 40 EUR", "Hospital co-pay due", "Eigen risico 385", "Physiotherapy session", "Declaratie huisarts"]) expect(looksHealthRelated(t)).toBe(true);
  });
  it("lets ordinary bills through", () => expect(looksHealthRelated("Electricity March 120 kWh total 54.20")).toBe(false));
});
