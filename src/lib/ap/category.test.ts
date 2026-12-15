import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import { parseStoredState } from "../data/validate-state";
import { categoryOptions, codingOf, inCategory, UNCODED } from "./category";

describe("category filter and options", () => {
  const s = createSeedState();
  const [a, b, c] = s.invoices;
  const coded = { ...s, ap: { coding: { [a.id]: { bucket: "6200 Telecom", by: "manual" as const, at: "2026-12-01" }, [b.id]: { bucket: "6200 telecom", by: "auto" as const, at: "2026-12-01" } } } };
  it("matches by bucket regardless of case, and finds the uncoded", () => {
    expect(inCategory(coded, a, "6200 Telecom")).toBe(true);
    expect(inCategory(coded, b, "6200 Telecom")).toBe(true);
    expect(inCategory(coded, c, "6200 Telecom")).toBe(false);
    expect(inCategory(coded, c, UNCODED)).toBe(true);
    expect(inCategory(coded, a, UNCODED)).toBe(false);
    expect(inCategory(coded, c, "")).toBe(true);
  });
  it("lists each bucket once, ignoring codes on deleted bills", () => {
    const withGhost = { ...coded, ap: { coding: { ...coded.ap.coding, ghost: { bucket: "Gone", by: "manual" as const, at: "2026-12-01" } } } };
    const opts = categoryOptions(withGhost);
    expect(opts.filter((o) => o.toLowerCase() === "6200 telecom")).toHaveLength(1);
    expect(opts).not.toContain("Gone");
    expect(codingOf(coded, c)).toBeNull();
  });
  it("a category set by the person survives save and reload", () => {
    const back = parseStoredState(JSON.stringify(coded))!;
    expect(back.dropped).toBe(0);
    expect(back.state.ap?.coding?.[a.id]).toEqual({ bucket: "6200 Telecom", by: "manual", at: "2026-12-01" });
  });
});

describe("exports carry the category and the source file", () => {
  it("adds both columns to the bill CSV and to the filtered CSV", async () => {
    const { invoicesCsv } = await import("../bulk");
    const { exportCsv } = await import("../filtered-export");
    const s = createSeedState();
    const inv = { ...s.invoices.find((i) => i.source !== "demo" && !i.medical) ?? s.invoices[0], origin: { file: "nov.txt", snippets: [] } };
    const coding = { [inv.id]: { bucket: "6200 Telecom", by: "manual" as const, at: "2026-12-01" } };
    const csv = invoicesCsv([inv], coding);
    expect(csv.split("\r\n")[0]).toMatch(/Category,Tags,Source file$/);
    expect(csv).toContain("6200 Telecom,,nov.txt");
    const out = exportCsv({ ...s, invoices: [inv], ap: { coding } }, { dispute: "all", includeMedical: true });
    expect(out.text.split("\n")[0]).toMatch(/,category,tags$/);
    expect(out.text).toContain("6200 Telecom");
  });
});

import { cleanTag, hasTag, tagOptions, withTags } from "./category";
describe("tags", () => {
  it("de-duplicates ignoring case, caps at eight and cleans text", () => {
    expect(withTags(["Audit"], ["audit", " Q4 ", "", "x".repeat(50)])).toEqual(["Audit", "Q4", "x".repeat(30)]);
    expect(withTags(["a", "b"], [], ["A"])).toEqual(["b"]);
    expect(withTags([], Array.from({ length: 12 }, (_, i) => `t${i}`))).toHaveLength(8);
    expect(cleanTag("a\u0000\nb")).toBe("a b");
  });
  it("filters and lists tags, and survives save and reload; bad tags are dropped", () => {
    const s = createSeedState(), a = s.invoices[0];
    const t = { ...s, ap: { tags: { [a.id]: ["Audit", "Q4"], ghost: ["Gone"] } } };
    expect(hasTag(t, a, "audit")).toBe(true);
    expect(hasTag(t, s.invoices[1], "audit")).toBe(false);
    expect(tagOptions(t)).toEqual(["Audit", "Q4"]);
    const back = parseStoredState(JSON.stringify(t))!;
    expect(back.state.ap?.tags?.[a.id]).toEqual(["Audit", "Q4"]);
    const bad = { ...s, ap: { tags: { [a.id]: ["ok", "OK"], [s.invoices[1].id]: "nope" } } };
    expect(parseStoredState(JSON.stringify(bad))!.state.ap?.tags).toBeUndefined();
  });
});
