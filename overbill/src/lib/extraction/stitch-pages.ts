/**
 * Puts a table that runs over several pages back into one before anything is added up: the headers and footers each page repeats are
 * dropped, and a row whose name ends one page and whose figures start the next is joined. One page is returned untouched.
 */
import { pageMarker } from "./pdf-pages";

const MONEY = /\d[.,]\d{2}(?!\d)/;
const FIGURES_ONLY = /^(?:(?:EUR|USD|GBP)\b|[€$£\d\s.,x×=@%()|-])+$/i;
const HEADER = /\b(?:description|omschrijving|item|qty|quantity|aantal|price|prijs|rate|amount|bedrag|total|totaal)\b/gi;
const CONTINUED = /^\W*(?:(?:table\s+)?continued(?:\s+(?:on|from)\s+(?:the\s+)?(?:next|previous)\s+page)?|cont(?:'d|\.)|vervolg|wordt\s+vervolgd|fortsetzung)\W*$/i;
const TOP = 6, BOTTOM = 4;

const key = (l: string) => l.trim().toLowerCase().replace(/\s+/g, " ").replace(/\d+/g, "#");
/** A line that is nothing but a page number. "Page 2 of 3  Hosting 10.00" is kept: it carries a charge. */
const pageOnly = (l: string) => !MONEY.test(l) && !!pageMarker(l) && l.trim().length <= 30;

export function stitchPages(pages: readonly (readonly string[])[]): { lines: string[]; joined: number; dropped: number } {
  if (pages.length < 2) return { lines: pages.flatMap((p) => [...p]), joined: 0, dropped: 0 };
  // Money lines are never treated as page furniture: two pages may well carry the same charge.
  const edge = (from: (p: readonly string[]) => readonly string[]) => {
    const seen = new Map<string, number>();
    for (const p of pages) for (const k of new Set(from(p).filter((l) => !MONEY.test(l)).map(key))) seen.set(k, (seen.get(k) ?? 0) + 1);
    return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));
  };
  const tops = edge((p) => p.slice(0, TOP)), bottoms = edge((p) => p.slice(-BOTTOM));
  // A line with figures and no words: the second half of a row whose name sits above it.
  const figuresOnly = (l?: string) => !!l && MONEY.test(l) && FIGURES_ONLY.test(l);
  const waiting = (l?: string) => !!l && !MONEY.test(l) && /\p{L}{3}/u.test(l) && !/[:?!]\s*$/.test(l) && (l.match(HEADER)?.length ?? 0) < 2;
  // Text seen directly above bare figures on an earlier page is a row name, however often it repeats.
  const names = pages.map((p) => new Set(p.filter((l, i) => waiting(l) && figuresOnly(p[i + 1])).map(key)));
  const out: string[] = [];
  let joined = 0, dropped = 0;
  pages.forEach((page, n) => {
    let body = page.filter((l) => l.trim() && !CONTINUED.test(l) && !pageOnly(l));
    dropped += page.filter((l) => l.trim()).length - body.length;
    let from = 0, to = body.length;
    // Only an unbroken run at the edge is furniture. The first page keeps its header: it names the vendor and the columns.
    if (n > 0) while (from < Math.min(to, TOP) && !MONEY.test(body[from]) && (tops.has(key(body[from])) || (body[from].match(HEADER)?.length ?? 0) >= 2)) {
      // Repeated text directly above bare figures, with no name waiting from the page before, is that row's name.
      if (/\p{L}{3}/u.test(body[from].replace(HEADER, "")) && figuresOnly(body[from + 1]) && !waiting(out[out.length - 1])) break;
      from++;
    }
    // When the next page opens with bare figures, the last text line under the rows here is their name, however often it repeats.
    const splitAhead = figuresOnly(pages[n + 1]?.find((l) => l.trim() && !CONTINUED.test(l) && !pageOnly(l) && (!tops.has(key(l)) || names.slice(0, n + 1).some((s) => s.has(key(l)))) && (l.match(HEADER)?.length ?? 0) < 2));
    while (to > from && body.length - to < BOTTOM && !MONEY.test(body[to - 1]) && bottoms.has(key(body[to - 1]))) {
      if (splitAhead && waiting(body[to - 1]) && MONEY.test(body[to - 2] ?? "")) break;
      to--;
    }
    dropped += from + (body.length - to);
    body = body.slice(from, to);
    const last = out[out.length - 1], first = body[0];
    if (n > 0 && last && first && !MONEY.test(last) && /\p{L}{3}/u.test(last) && !/[:?!]\s*$/.test(last) && (last.match(HEADER)?.length ?? 0) < 2 && MONEY.test(first) && FIGURES_ONLY.test(first)) {
      out[out.length - 1] = `${last}  ${first}`; body = body.slice(1); joined++;
    }
    out.push(...body);
  });
  return { lines: out, joined, dropped };
}
