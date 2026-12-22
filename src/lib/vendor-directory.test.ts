import { describe, expect, it } from "vitest";
import { findVendor, parseDirectory } from "./vendor-directory";

const ok = { name: "Example Energy", aliases: ["Example Energie"], disputeEmail: "billing@example.com", sourceUrl: "https://example.com/contact", lastChecked: "2026-12-22" };

describe("vendor directory", () => {
  it("drops entries without a source and keeps the rest", () => {
    expect(parseDirectory([ok, { name: "No Source", disputeEmail: "a@example.com" }, { ...ok, sourceUrl: "http://example.com" }])).toEqual([ok]);
  });
  it("matches whole names and aliases only", () => {
    const list = parseDirectory([ok]);
    expect(findVendor(list, "example energie")?.name).toBe("Example Energy");
    expect(findVendor(list, "Example")).toBeNull();
    expect(findVendor(list, "")).toBeNull();
  });
});
