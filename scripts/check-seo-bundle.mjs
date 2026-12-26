// Runs as part of `npm run build`: starts the built server, loads every search page, and fails if any script it pulls in was built
// from the quant engine. Source maps say which files went into each script; they exist only for this check and are deleted after it.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const ENGINE = /\bsrc\/(quant|lib\/quant)\//;
const sourcesOf = (map) => (map.sections ? map.sections.flatMap((s) => sourcesOf(s.map)) : map.sources ?? []);
const maps = walk(".next/static").filter((f) => f.endsWith(".map"));
const routes = readFileSync("src/lib/seo/routes.ts", "utf8");
const list = (name) => [...routes.match(new RegExp(`${name} = \\[(.*?)\\]`))[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
// Paths can be given by hand to try the check on another page: `... check-seo-bundle.mjs /how-it-works` should fail.
const paths = process.argv.length > 2 ? process.argv.slice(2) : list("SEO_SECTIONS").flatMap((s) => [`/${s}`, ...list("SEO_SLUGS").map((slug) => `/${s}/${slug}`)]);

let server;
const polyfills = JSON.parse(readFileSync(".next/build-manifest.json", "utf8")).polyfillFiles;
const fail = (msg) => { throw new Error(`SEO bundle check: ${msg}`); };
try {
  const engineIn = (script) => {
    const file = join(".next", script);
    const url = /\/\/# sourceMappingURL=(\S+)\s*$/.exec(readFileSync(file, "utf8"))?.[1];
    const map = url ? join(file, "..", decodeURIComponent(url)) : `${file}.map`;
    if (!existsSync(map)) return null;
    return sourcesOf(JSON.parse(readFileSync(map, "utf8"))).find((s) => ENGINE.test(s)) ?? "";
  };
  if (!walk(".next/static").some((f) => f.endsWith(".js") && engineIn(f.slice(".next/".length)))) fail("no built script maps to the engine, so the check would prove nothing (build with SEO_CHECK_MAPS=1)");

  const port = await new Promise((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port), "-H", "127.0.0.1"], { stdio: "ignore" });
  const get = (p) => fetch(`http://127.0.0.1:${port}${p}`, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
  for (let i = 0; ; i++) {
    try { await get("/llms.txt"); break; } catch { if (i > 100) fail("the built server did not start"); await new Promise((r) => setTimeout(r, 200)); }
  }
  for (const path of paths) {
    const res = await get(path);
    if (res.status !== 200) fail(`${path} answered ${res.status}`);
    const html = await res.text();
    if (!/<meta name="robots" content="index, follow"/.test(html)) fail(`${path} is not indexable`);
    const scripts = [...new Set([...html.matchAll(/static\/[^"'\\\s?]+\.js/g)].map((m) => decodeURIComponent(m[0])))];
    if (!scripts.length) fail(`${path}: no scripts found, the page format may have changed`);
    for (const script of scripts) {
      const hit = engineIn(script);
      // Next's polyfills and the bundler's small runtime ship without maps; anything else without one cannot be vouched for.
      if (hit === null && !polyfills.includes(script) && !/\/turbopack-[\w-]+\.js$/.test(script)) fail(`${path} loads ${script}, which has no source map`);
      if (hit) fail(`${path} loads ${script}, which contains ${hit}`);
    }
  }
  console.log(`SEO bundle check passed: ${paths.length} pages, none load the quant engine.`);
} finally {
  server?.kill();
  if (process.argv.length <= 2) for (const f of maps) rmSync(f, { force: true });
}
