import { describe, expect, it } from "vitest";
import { lookalikeVendors, nameKey } from "./lookalike-vendor";
import type { Vendor } from "../types";

const v = (id: string, name: string) => ({ id, name } as Vendor);

describe("look-alike vendor names", () => {
  it("finds a Cyrillic letter inside a Latin name", () => {
    const r = lookalikeVendors([v("1", "Аcme GmbH")]);
    expect(r).toEqual([expect.objectContaining({ kind: "homoglyph", vendorId: "1" })]);
  });
  it("pairs a homoglyph vendor with the real one", () => {
    const r = lookalikeVendors([v("1", "Acme GmbH"), v("2", "Аcme GmbH")]);
    expect(r.some((x) => x.kind === "homoglyph" && x.otherId === "2")).toBe(true);
  });
  it("finds zero-width characters", () => {
    expect(lookalikeVendors([v("1", "Ac​me BV")])[0].kind).toBe("hidden_characters");
  });
  it("flags a changed legal form and a one-character slip, not unrelated names", () => {
    expect(lookalikeVendors([v("1", "Northwind Traders BV"), v("2", "Northwind Traders LLC")])[0].kind).toBe("suffix_swap");
    expect(lookalikeVendors([v("1", "Stadtwerke Köln"), v("2", "Stadtwerke Koln")]).length).toBe(0); // accent only: same vendor, not an imitation
    expect(lookalikeVendors([v("1", "Microsoft Ireland"), v("2", "Microsft Ireland")])[0].kind).toBe("near_name");
    expect(lookalikeVendors([v("1", "Acme GmbH"), v("2", "Globex GmbH")])).toEqual([]);
  });
  it("folds case, punctuation and legal suffixes into one key", () => {
    expect(nameKey("ACME, B.V.")).toEqual({ core: "acme", suffix: "bv" });
  });
});

describe("numbered vendors", () => {
  it("does not pair Hosting 1 with Hosting 2", () => {
    expect(lookalikeVendors([v("1", "Hosting Provider 1"), v("2", "Hosting Provider 2")])).toEqual([]);
  });
});
