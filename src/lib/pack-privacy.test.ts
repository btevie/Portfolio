import { describe, expect, it } from "vitest";
import { isMedicalPack, termsInPack } from "./pack-privacy";

describe("what the pack server may see", () => {
  it("keeps medical bills in the browser", () => {
    expect(isMedicalPack(true, { vendorName: "Acme" })).toBe(true);
    expect(isMedicalPack(false, { invoice: { vendorName: "City Hospital" } })).toBe(true);
    expect(isMedicalPack(false, { kit: { evidence: ["Ibuprofen 400 mg"] } })).toBe(true);
    expect(isMedicalPack(false, { vendorName: "Acme Energy", lines: ["Standing charge"] })).toBe(false);
  });
  it("sends only the words to hide that are in the pack", () => {
    expect(termsInPack(["Jane", "Sam Patient", "INV-9"], { message: "Dear jane" })).toEqual(["Jane"]);
  });
});
