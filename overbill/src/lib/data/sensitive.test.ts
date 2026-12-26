import { describe, expect, it } from "vitest";
import type { AppState } from "@/lib/types";
import { hasSensitiveData } from "./sensitive";

const s = (invoices: object[], medicalBills = {}) => ({ invoices, medicalBills }) as unknown as AppState;

describe("what counts as sensitive", () => {
  it("is a medical bill of the person's own", () => {
    expect(hasSensitiveData(s([{ id: "a", source: "upload", medical: true }]))).toBe(true);
    expect(hasSensitiveData(s([{ id: "a", source: "upload" }], { a: {} }))).toBe(true);
  });
  it("is not an ordinary bill or sample data", () => {
    expect(hasSensitiveData(s([{ id: "a", source: "upload" }]))).toBe(false);
    expect(hasSensitiveData(s([{ id: "a", source: "demo", medical: true }]))).toBe(false);
  });
});
