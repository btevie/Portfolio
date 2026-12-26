import { describe, expect, it } from "vitest";
import { feedbackBody, safeRoute } from "./feedback";

describe("feedback draft", () => {
  it("keeps only the top-level section of the route", () => {
    expect(safeRoute("/invoices/inv-northwind-3?x=1")).toBe("/invoices");
    expect(safeRoute("/")).toBe("/");
  });
  it("holds version and browser basics only", () => {
    const body = feedbackBody({ ua: "UA", lang: "en", viewport: "1x1", route: "/invoices" });
    expect(body).toMatch(/App version:/);
    expect(body).not.toMatch(/inv-|€|\$|vendor:|total/i);
  });
});
