import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** WCAG 2.2 AA from the real stylesheet: 4.5:1 for text, 3:1 for focus rings, input borders and other interface parts. */
const css = readFileSync(join(__dirname, "../app/globals.css"), "utf8");
const block = (sel: RegExp) => { const m = css.match(sel); if (!m) throw new Error(`missing ${sel}`); return m[1]; };
const tokens = (body: string) => Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const dark = tokens(block(/^:root \{([\s\S]*?)^\}/m));
const light = { ...dark, ...tokens(block(/^:root\[data-theme="light"\] \{([\s\S]*?)^\}/m)) };

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
function rgb(v: string): [number, number, number] {
  const hex = v.match(/^#([0-9a-f]{6})$/i);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16) / 255) as [number, number, number];
  const ok = v.match(/^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/);
  if (!ok) throw new Error(`unreadable colour ${v}`);
  const [L, C, h] = [Number(ok[1]), Number(ok[2]), (Number(ok[3]) * Math.PI) / 180];
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, bl = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return [r, g, bl].map((x) => Math.min(1, Math.max(0, gamma(x)))) as [number, number, number];
}
const lum = (v: string) => { const [r, g, b] = rgb(v).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const TEXT: [string, string][] = [
  ["foreground", "background"], ["foreground", "card"], ["card-foreground", "card"], ["popover-foreground", "popover"],
  ["muted-foreground", "background"], ["muted-foreground", "card"], ["muted-foreground", "muted"], ["muted-foreground", "accent"],
  ["primary-foreground", "primary"], ["secondary-foreground", "secondary"], ["accent-foreground", "accent"],
  ["sidebar-foreground", "sidebar"], ["sidebar-primary-foreground", "sidebar-primary"], ["sidebar-accent-foreground", "sidebar-accent"],
  ["ok", "ok-bg"], ["warn", "warn-bg"], ["bad", "bad-bg"], ["ok", "card"], ["warn", "card"], ["bad", "card"], ["ok", "background"], ["warn", "background"], ["bad", "background"],
  ["destructive", "card"], ["destructive", "background"], ["primary", "card"], ["primary", "background"],
  ["hero-foreground", "hero"], ["hero-muted", "hero"], ["hero-foreground", "hero-clear"],
];
const PARTS: [string, string][] = [["ring", "background"], ["ring", "card"], ["input", "card"], ["input", "background"]];

describe.each([["dark", dark], ["light", light]] as const)("WCAG AA contrast, %s theme", (_name, t) => {
  it.each(TEXT)("text %s on %s is at least 4.5:1", (fg, bg) => { expect(ratio(t[fg], t[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5); });
  it.each(PARTS)("%s against %s is at least 3:1", (fg, bg) => { expect(ratio(t[fg], t[bg]), `${fg} against ${bg}`).toBeGreaterThanOrEqual(3); });
});
