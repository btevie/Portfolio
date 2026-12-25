import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PUBLIC_ROUTES } from "../seo";
import { authority, depths, gatePages, orphansAndSinks, parsePage, similarities, type Page } from "./graph";
import { rankCandidates } from "./gsc";
import { publicEntries, quantPaths } from "./imports";

const page = (path: string, links: string[], text = `${path} has words that no other page on this site uses ${path}`, noindex = false): Page => ({ path, links, text, noindex });
const good = [page("/", ["/a"], "check a bill for charges you never agreed to before you pay it"), page("/a", ["/"], "our prices are listed here with what each plan includes each month")];

describe("link graph", () => {
  it("measures depth and finds orphans and sinks", () => {
    const pages = [page("/", ["/a"]), page("/a", ["/b"]), page("/b", []), page("/lost", ["/"])];
    expect(depths(pages).get("/b")).toBe(2);
    expect(orphansAndSinks(pages)).toEqual({ orphans: ["/lost"], sinks: ["/b"] });
  });
  it("shares all authority, more to the linked page", () => {
    const rank = authority([page("/", ["/a"]), page("/a", ["/"]), page("/b", ["/"])]);
    expect([...rank.values()].reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    expect(rank.get("/")!).toBeGreaterThan(rank.get("/b")!);
  });
  it("fails copies, noindex pages in the sitemap and unknown sitemap entries", () => {
    expect(gatePages(good, ["/", "/a"])).toEqual([]);
    const same = "one two three four five six seven eight";
    expect(similarities([page("/", [], same), page("/a", [], same)])[0].score).toBe(1);
    const out = gatePages([page("/", ["/a"], same), page("/a", ["/"], same, true)], ["/a", "/gone"]);
    expect(out).toEqual(["too alike (1.00): / and /a", "noindex page in the sitemap: /a", "in the sitemap but not checked: /gone"]);
  });
  it("reads links, noindex and main text from served HTML", () => {
    const p = parsePage("/a", '<meta name="robots" content="noindex"/><a href="/b?x=1#y">b</a><a href="//evil.test">e</a><nav>menu</nav><main><header>top</header><p>Tom &amp; Jerry</p><script>var q</script></main>');
    expect(p).toEqual({ path: "/a", links: ["/b"], text: "Tom & Jerry", noindex: true });
  });
});

describe("public bundles", () => {
  const src = join(__dirname, "../..");
  it("import no quant engine", () => {
    const entries = publicEntries(src, PUBLIC_ROUTES);
    expect(entries.length).toBeGreaterThanOrEqual(PUBLIC_ROUTES.length);
    expect(entries.flatMap((e) => quantPaths(e.file, src))).toEqual([]);
  });
  it("would notice one that did", () => expect(quantPaths(join(src, "quant/frontier5/billProof.ts"), src).length).toBeGreaterThan(0));
});

describe("search console candidates", () => {
  const rows = [
    { page: "/good", clicks: 100, impressions: 1000 },
    { page: "/weak", clicks: 5, impressions: 1000 },
    { page: "/dead", clicks: 0, impressions: 2000 },
    { page: "/thin", clicks: 0, impressions: 50 },
    { page: "/ai", clicks: 0, impressions: 300, scope: "generativeAi" as const },
  ];
  it("ranks only pages whose best case is below typical, within their own scope", () => {
    expect(rankCandidates(rows).map((c) => [c.page, c.action])).toEqual([["/dead", "consider_noindex"], ["/weak", "rewrite_title"]]);
  });
  it("keeps platform properties apart", () => {
    const tt = rows.slice(0, 2).map((r) => ({ ...r, property: "https://www.tiktok.com/@someone" }));
    expect(rankCandidates(tt)[0].platform).toBe("tiktok");
  });
});
