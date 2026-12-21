import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? (n === "node_modules" ? [] : walk(p)) : p.endsWith(".tsx") && !p.endsWith(".test.tsx") ? [p] : []; });
const files = [...walk(join(root, "components")), ...walk(join(root, "app"))];

describe("accessibility, checked in the source", () => {
  it("every control whose only content is an icon has an accessible name", () => {
    const bad: string[] = [];
    for (const f of files) {
      const s = readFileSync(f, "utf8");
      const icons = [...s.matchAll(/import\s*\{([^}]*)\}\s*from\s*"lucide-react"/g)].flatMap((m) => m[1].split(",").map((x) => x.trim().split(/\s+as\s+/).pop()!)).filter(Boolean);
      if (!icons.length) continue;
      const re = new RegExp(`<(button|Button|a|Link)\\b((?:[^<>]|=>|\\{[^{}]*\\})*)>\\s*<(${icons.join("|")})\\b[^<>]*?/>\\s*</\\1>`, "g");
      for (const m of s.matchAll(re)) if (!/aria-label|aria-labelledby|title=|sr-only/.test(m[2])) bad.push(`${f.replace(root, "src")}:${s.slice(0, m.index).split("\n").length}`);
    }
    expect(bad).toEqual([]);
  });
  it("no element removes the focus outline without putting a visible replacement", () => {
    const bad: string[] = [];
    // Dialog panels take focus from code and the drop zone defines its own ring in a separate class string.
    for (const f of files.filter((x) => !/ui\/(dialog|alert-dialog|file-dropzone)\.tsx$/.test(x))) {
      const s = readFileSync(f, "utf8");
      for (const m of s.matchAll(/className=(?:"([^"]*)"|\{[^}]*?"([^"]*outline-none[^"]*)")/g)) {
        const c = m[1] ?? m[2] ?? "";
        if (/(^|\s)(outline-none|focus:outline-none)(\s|$)/.test(c) && !/(focus(-visible|-within)?|data-highlighted):(ring|border|outline(?!-none)|shadow|bg|underline)/.test(c)) bad.push(`${f.replace(root, "src")}: ${c.slice(0, 80)}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it("positive tabindex values are never used (they break the natural tab order)", () => {
    const bad = files.filter((f) => /tabIndex=\{?["']?[1-9]/.test(readFileSync(f, "utf8"))).map((f) => f.replace(root, "src"));
    expect(bad).toEqual([]);
  });
});
