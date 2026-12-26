/**
 * Follows static imports from the public pages and reports any route into the quant engines (src/quant). Type-only imports ship nothing,
 * and `import()` is a separate chunk fetched only when that code runs.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const SPEC = /(?:^|\n)\s*(?:import|export)\s+(?!type\s)(?:[^'";]*?\sfrom\s*)?["']([^"']+)["']/g;

function resolveFile(from: string, spec: string, src: string): string | null {
  const base = spec.startsWith("@/") ? join(src, spec.slice(2)) : spec.startsWith(".") ? resolve(dirname(from), spec) : null;
  if (!base) return null;
  return [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find((f) => existsSync(f) && statSync(f).isFile()) ?? null;
}

/** One import chain from `entry` to each engine file it reaches. `src/quant/detect` is not one of the numbered levels. */
export function quantPaths(entry: string, src: string): string[][] {
  const quant = join(src, "quant") + sep, detect = join(src, "quant", "detect") + sep, found: string[][] = [], parent = new Map<string, string | null>([[entry, null]]), queue = [entry];
  for (let i = 0; i < queue.length; i++) {
    const file = queue[i];
    if (file.startsWith(quant) && !file.startsWith(detect)) {
      const chain: string[] = [];
      for (let f: string | null = file; f; f = parent.get(f)!) chain.unshift(relative(src, f));
      found.push(chain);
    }
    if (!/\.tsx?$/.test(file)) continue;
    for (const m of readFileSync(file, "utf8").matchAll(SPEC)) {
      const next = resolveFile(file, m[1], src);
      if (next && !parent.has(next)) { parent.set(next, file); queue.push(next); }
    }
  }
  return found;
}

export const PUBLIC_PREFIXES = ["check", "tools", "templates", "guides"];

/** Every page and layout file of the public routes, including anything under the public prefixes. */
export function publicEntries(src: string, routes: readonly string[]): { route: string; file: string }[] {
  const app = join(src, "app");
  const pages = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? pages(join(dir, e.name)) : /^(page|layout)\.tsx$/.test(e.name) ? [join(dir, e.name)] : [])) : []);
  const own = routes.flatMap((r) => ["page.tsx", "layout.tsx"].map((n) => ({ route: r, file: join(app, r.slice(1), n) })).filter((x) => existsSync(x.file)));
  const nested = PUBLIC_PREFIXES.flatMap((p) => pages(join(app, p)).map((file) => ({ route: `/${p}`, file })));
  return [{ route: "(root layout)", file: join(app, "layout.tsx") }, ...own, ...nested].filter((x) => existsSync(x.file));
}
