/**
 * SEO and bundle gate for the public pages. Run against a served production build:
 *   npm run build && OVERBILL_PUBLIC_URL=http://localhost:3000 npm start
 *   npm run gate -- --base http://localhost:3000 [--gsc rows.json]
 * Without --base only the import check runs. Exits 1 on any failure.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PUBLIC_ROUTES } from "../src/lib/seo";
import { authority, depths, gatePages, parsePage, similarities, type Page } from "../src/lib/seo-gate/graph";
import { rankCandidates } from "../src/lib/seo-gate/gsc";
import { publicEntries, quantPaths } from "../src/lib/seo-gate/imports";

const arg = (name: string) => { const i = process.argv.indexOf(name); return i < 0 ? undefined : process.argv[i + 1]; };

async function main() {
  const src = resolve(__dirname, "../src"), failures: string[] = [];
  const entries = publicEntries(src, PUBLIC_ROUTES);
  const leaks = new Map<string, string>(); // one line per engine file, however many pages reach it
  for (const e of entries) for (const chain of quantPaths(e.file, src)) leaks.set(chain[chain.length - 1], chain.join(" -> "));
  for (const chain of leaks.values()) failures.push(`quant engine in a public bundle: ${chain}`);
  console.log(`import check: ${entries.length} public page and layout files`);

  const base = arg("--base")?.replace(/\/$/, "");
  if (base) {
    const map = await fetch(join(base, "sitemap.xml").replace(":/", "://"));
    const sitemap = [...(await map.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
    if (!sitemap.length) failures.push("the sitemap is empty: start the server with OVERBILL_PUBLIC_URL set");
    const pages: Page[] = [];
    for (const path of new Set([...PUBLIC_ROUTES, ...sitemap])) {
      const res = await fetch(base + path, { redirect: "manual" });
      if (res.status !== 200) { failures.push(`${path} answered ${res.status}`); continue; }
      pages.push(parsePage(path, await res.text(), res.headers.get("x-robots-tag") ?? ""));
    }
    const depth = depths(pages), rank = authority(pages);
    console.log("\npage                 depth  authority  words  links");
    for (const p of pages) console.log(`${p.path.padEnd(20)} ${String(depth.get(p.path) ?? "-").padStart(5)}  ${rank.get(p.path)!.toFixed(3).padStart(9)}  ${String(p.text.split(" ").length).padStart(5)}  ${p.links.length}`);
    const top = similarities(pages)[0];
    if (top) console.log(`\nmost alike: ${top.a} and ${top.b} (${top.score.toFixed(2)})`);
    failures.push(...gatePages(pages, sitemap));
  } else console.log("no --base: link, similarity and sitemap checks skipped");

  const gsc = arg("--gsc");
  if (gsc) console.table(rankCandidates(JSON.parse(readFileSync(gsc, "utf8"))).slice(0, 20));

  console.log(failures.length ? `\nGATE FAILED (${failures.length})\n${failures.map((f) => `  - ${f}`).join("\n")}` : "\nGATE PASSED");
  process.exitCode = failures.length ? 1 : 0;
}

void main();
