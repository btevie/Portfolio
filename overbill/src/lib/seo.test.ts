import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import { NOINDEX_SOURCE, PUBLIC_ROUTES, siteUrl } from "./seo";
import { findingHref, findingRef, isFindingRef, tagRef, vendorAddress, vendorFromAddress, vendorHref } from "./private-ref";
import { sha256Sync } from "./tamper-log";

// The same anchoring Next applies to a headers() source.
const noindex = (path: string) => new RegExp(`^${NOINDEX_SOURCE}$`).test(path);

describe("what search engines may see", () => {
  it("marks app, vault, bill, export and API paths noindex, and no public page", () => {
    for (const p of ["/dashboard", "/invoices", "/invoices/abc", "/medical-audit", "/settings", "/data", "/books", "/api/pro/dispute-pack", "/demo", "/pricing-old", "/help/x"]) expect(noindex(p), p).toBe(true);
    for (const p of [...PUBLIC_ROUTES, "/robots.txt", "/sitemap.xml"]) expect(noindex(p), p).toBe(false);
  });
  it("robots.txt allows only public pages and what they need to draw", () => {
    const rules = robots().rules as { allow: string[]; disallow: string };
    expect(rules.disallow).toBe("/");
    expect(rules.allow).toContain("/$");
    expect(rules.allow).toContain("/_next/static/");
    for (const p of ["/invoices", "/dashboard", "/api/", "/medical-audit"]) expect(rules.allow).not.toContain(p);
  });
  it("takes only a web address as the site address", () => {
    expect(siteUrl("https://example.test/")).toBe("https://example.test");
    expect(siteUrl("javascript:alert(1)")).toBeUndefined();
    expect(siteUrl("")).toBeUndefined();
  });
  it("puts no words from a bill in a finding's address, nor anything a guess can be checked against", () => {
    const id = "inv-up-1:unexpected_fee:Psychiatry%20surcharge-l1";
    expect(findingHref("inv-up-1", id)).not.toMatch(/psychiatry/i);
    expect(findingRef(id)).not.toBe(sha256Sync(id).slice(0, 16));
    expect(findingRef(id)).toBe(findingRef(id));
    for (const old of [id, sha256Sync(id).slice(0, 16), findingRef(id)]) expect(isFindingRef(old, id)).toBe(true);
  });
  it("gives a vendor saved under its name an address without it, and leaves stored ids alone", () => {
    const old = "v-sunrise-fertility-clinic-my1qcylg-4fb687";
    const vendors = [{ id: old }, { id: "v-my1qkbw4-5d3651" }, { id: "v-northwind" }];
    expect(vendorHref(old)).not.toMatch(/sunrise|fertility/);
    expect(vendorFromAddress(vendorAddress(old), vendors)).toBe(old);
    expect(vendorFromAddress(old, vendors)).toBe(old);
    expect(vendorHref("v-my1qkbw4-5d3651")).toBe("/vendors/v-my1qkbw4-5d3651");
    expect(vendorHref("v-northwind")).toBe("/vendors/v-northwind");
    expect(tagRef("therapy")).not.toMatch(/therapy/);
  });
});
