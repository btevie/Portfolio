/** Pure checks on the public pages: how they link to each other and how alike their text is. */
export interface Page { path: string; links: string[]; text: string; noindex: boolean }

/** Clicks from the home page; a page not reached is left out. */
export function depths(pages: readonly Page[], root = "/"): Map<string, number> {
  const by = new Map(pages.map((p) => [p.path, p]));
  const out = new Map<string, number>(by.has(root) ? [[root, 0]] : []);
  const queue = [...out.keys()];
  for (let i = 0; i < queue.length; i++)
    for (const next of by.get(queue[i])!.links) if (by.has(next) && !out.has(next)) { out.set(next, out.get(queue[i])! + 1); queue.push(next); }
  return out;
}

/** Links to other pages in the set, without repeats. */
const internal = (p: Page, paths: ReadonlySet<string>) => [...new Set(p.links)].filter((l) => l !== p.path && paths.has(l));

export function orphansAndSinks(pages: readonly Page[], root = "/") {
  const paths = new Set(pages.map((p) => p.path)), reached = depths(pages, root);
  const inbound = new Set(pages.flatMap((p) => internal(p, paths)));
  return {
    orphans: pages.filter((p) => p.path !== root && (!inbound.has(p.path) || !reached.has(p.path))).map((p) => p.path),
    sinks: pages.filter((p) => !internal(p, paths).length).map((p) => p.path),
  };
}

/** PageRank by power iteration. A sink's score is shared among all pages. */
export function authority(pages: readonly Page[], damping = 0.85, rounds = 50): Map<string, number> {
  const n = pages.length, paths = new Set(pages.map((p) => p.path));
  let rank = new Map(pages.map((p) => [p.path, 1 / n]));
  for (let r = 0; r < rounds; r++) {
    const links = pages.map((p) => [p.path, internal(p, paths)] as const);
    const loose = links.reduce((a, [path, to]) => (to.length ? a : a + rank.get(path)!), 0);
    const next = new Map(pages.map((p) => [p.path, (1 - damping) / n + (damping * loose) / n]));
    for (const [path, to] of links) for (const t of to) next.set(t, next.get(t)! + (damping * rank.get(path)!) / to.length);
    rank = next;
  }
  return rank;
}

export function shingles(text: string, size = 5): Set<string> {
  const w = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(w.length < size ? (w.length ? [w.join(" ")] : []) : w.slice(0, w.length - size + 1).map((_, i) => w.slice(i, i + size).join(" ")));
}

/** Jaccard overlap of five-word runs, for every pair, highest first. */
export function similarities(pages: readonly Page[]): { a: string; b: string; score: number }[] {
  const sets = pages.map((p) => shingles(p.text)), out: { a: string; b: string; score: number }[] = [];
  for (let i = 0; i < pages.length; i++)
    for (let j = i + 1; j < pages.length; j++) {
      let both = 0;
      for (const s of sets[i]) if (sets[j].has(s)) both++;
      const either = sets[i].size + sets[j].size - both;
      out.push({ a: pages[i].path, b: pages[j].path, score: either ? both / either : 0 });
    }
  return out.sort((a, b) => b.score - a.score);
}

export const LIMITS = { maxDepth: 3, maxSimilarity: 0.5 };

export function gatePages(pages: readonly Page[], sitemap: readonly string[], limits = LIMITS): string[] {
  const failures: string[] = [];
  const { orphans, sinks } = orphansAndSinks(pages);
  for (const p of orphans) failures.push(`orphan: ${p}`);
  for (const p of sinks) failures.push(`sink (links to no other public page): ${p}`);
  for (const [p, d] of depths(pages)) if (d > limits.maxDepth) failures.push(`too deep (${d}): ${p}`);
  for (const s of similarities(pages)) if (s.score > limits.maxSimilarity) failures.push(`too alike (${s.score.toFixed(2)}): ${s.a} and ${s.b}`);
  const byPath = new Map(pages.map((p) => [p.path, p]));
  for (const p of sitemap) {
    if (!byPath.has(p)) failures.push(`in the sitemap but not checked: ${p}`);
    else if (byPath.get(p)!.noindex) failures.push(`noindex page in the sitemap: ${p}`);
  }
  return failures;
}

const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#x27|#39);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'", "#39": "'" })[e as "amp"]);

/** What the gate needs from a served page. Menus, headers and footers are left out of the text so shared chrome does not count as copying. */
export function parsePage(path: string, html: string, robotsHeader = ""): Page {
  const clean = html.replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1>/gi, " ");
  const links = [...clean.matchAll(/<a\b[^>]*?\shref="(\/(?!\/)[^"]*)"/gi)].map((m) => decode(m[1]).split(/[?#]/)[0].replace(/(.)\/$/, "$1"));
  const meta = clean.match(/<meta\b[^>]*name="robots"[^>]*>/i)?.[0] ?? "";
  const body = clean.match(/<main\b[\s\S]*<\/main>/i)?.[0] ?? clean;
  const text = decode(body.replace(/<(nav|header|footer)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  return { path, links, text, noindex: /noindex/i.test(robotsHeader) || /noindex/i.test(meta) };
}
