import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GO_KEYS } from "./keys";
import { PHONE_MENU, ROUTES, SIDEBAR, onScreen, route } from "./nav";

/** Screens outside the signed-in menus: public pages, sign-in, and developer pages. */
const NOT_LISTED = new Set(["/", "/agents", "/data", "/demo", "/how-it-works", "/log-in", "/methodology", "/phone", "/pricing", "/privacy", "/sign-up", "/terms", "/ui-kit"]);

function screens(dir: string, base = ""): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name.startsWith("[") ? [] : screens(join(dir, e.name), `${base}/${e.name}`)) : e.name === "page.tsx" ? [base || "/"] : []);
}

describe("navigation list", () => {
  it("names every screen, so a new page cannot be left unfindable", () => {
    const listed = new Set(ROUTES.map((r) => r.href));
    expect(screens(join(__dirname, "../app")).filter((s) => !listed.has(s) && !NOT_LISTED.has(s))).toEqual([]);
  });
  it("has no repeated id, address, name or go key", () => {
    for (const key of ["id", "href", "label", "go"] as const) {
      const values = ROUTES.map((r) => r[key]).filter(Boolean);
      expect(new Set(values).size).toBe(values.length);
    }
  });
  it("builds the menus and go keys from the same list", () => {
    for (const id of [...SIDEBAR.map((s) => s.id), ...PHONE_MENU.flat()]) expect(() => route(id)).not.toThrow();
    expect(Object.values(GO_KEYS).map((g) => g.href)).toEqual(ROUTES.filter((r) => r.go).map((r) => r.href));
  });
  it("does not treat a lookalike address as the same screen", () => {
    expect(onScreen("/invoices/abc", "/invoices")).toBe(true);
    expect(onScreen("/payments", "/pay")).toBe(false);
  });
});
