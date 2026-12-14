import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".tsx") ? [p] : []; });

describe("design tokens: one source of truth", () => {
  it("defines the numeral rule exactly once, with tabular figures", () => {
    const css = readFileSync(join(root, "app/globals.css"), "utf8");
    const rules = css.match(/^\.num\s*\{[^}]*\}/gm) ?? [];
    expect(rules).toHaveLength(1);
    expect(rules[0]).toContain("tabular-nums");
  });
  it("app components use colour tokens, not raw palette classes", () => {
    const raw = /\b(?:text|bg|border|ring|from|to|via|fill|stroke)-(?:sky|emerald|green|amber|blue|rose|orange|yellow|violet|purple|teal|cyan|indigo|pink|fuchsia|lime)-\d/;
    const bad = walk(join(root, "components")).filter((f) => !f.includes("/landing/")).filter((f) => raw.test(readFileSync(f, "utf8")));
    expect(bad.map((f) => f.replace(root, "src"))).toEqual([]);
  });
  it("the shared owl is decorative to screen readers: the words carry the meaning", () => {
    expect(readFileSync(join(root, "components/ui/owl.tsx"), "utf8")).toContain("aria-hidden");
  });
});
