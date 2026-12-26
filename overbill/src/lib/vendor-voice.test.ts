import { describe, expect, it } from "vitest";
import { withoutAdvice } from "./vendor-voice";

describe("notes to the sender stay out of the vendor's copy", () => {
  it("drops advice sentences and keeps the facts", () => {
    expect(withoutAdvice("The staffel is from an earlier year. Verify before disputing.")).toBe("The staffel is from an earlier year.");
    expect(withoutAdvice("A minimum term can be legitimate. Check the contract.")).toBe("A minimum term can be legitimate.");
    expect(withoutAdvice("The line shows EUR 1.100,00.")).toBe("The line shows EUR 1.100,00.");
  });
});
