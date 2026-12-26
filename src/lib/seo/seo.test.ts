import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import { eobGap, fromCents, repeatedLines, toCents } from "./calc";
import { TOPICS } from "./content";
import { isSeoPath, SEO_PATHS, SEO_SLUGS } from "./routes";

const B = (n: number) => BigInt(n);
const PRIVATE = ["/app", "/vault", "/invoices", "/export", "/dashboard", "/data", "/settings", "/demo", "/log-in"];

describe("calculators", () => {
  it("reads amounts to the cent and refuses ambiguous ones", () => {
    expect(["49.95", "49,95", "1.234,56", "1,234.56", "€ 12,5", "-3"].map(toCents)).toEqual([B(4995), B(4995), B(123456), B(123456), B(1250), B(-300)]);
    expect(["", "12.345.6", "1.234.56", "abc", "1.999"].map(toCents)).toEqual([null, null, null, null, B(199900)]);
    expect(fromCents(B(-5))).toBe("-0.05");
  });
  it("finds repeated lines and the money beyond the first", () => {
    const r = repeatedLines("Router rental 5.00\nrouter  rental 5,00\nSupport 12.50\nno amount here");
    expect(r.repeats).toEqual([{ text: "Router rental 5.00", times: 2, extra: B(500) }]);
    expect(r.read).toBe(3);
    expect(r.skipped).toEqual(["no amount here"]);
  });
  it("compares a bill with an EOB net of payments", () => expect(eobGap(B(15000), B(12000), B(2000))).toBe(B(5000)));
});

describe("search pages", () => {
  it("answers every H2 question in exactly two sentences", () => {
    for (const slug of SEO_SLUGS) for (const { q, a } of [...TOPICS[slug].check.answers, ...TOPICS[slug].guide.answers]) {
      expect(q.endsWith("?"), q).toBe(true);
      expect(a.split(/(?<=[.?!])\s+/).length, a).toBe(2);
    }
  });
  it("keeps private routes out of robots, llms.txt and the public path test", () => {
    const rules = robots().rules as { allow: string[]; disallow: string };
    expect(rules.disallow).toBe("/");
    const llms = readFileSync("public/llms.txt", "utf8");
    for (const p of PRIVATE) {
      expect(isSeoPath(p), p).toBe(false);
      expect(rules.allow.some((a) => p.startsWith(a.replace("$", ""))  && a !== "/$"), p).toBe(false);
      expect(llms).not.toContain(`](${p}`);
    }
  });
  it("lists every public page in llms.txt and links nothing that does not exist", () => {
    const links = [...readFileSync("public/llms.txt", "utf8").matchAll(/\]\((\/[^)]*)\)/g)].map((m) => m[1]);
    for (const path of SEO_PATHS.filter((p) => p.split("/").length === 3)) expect(links).toContain(path);
    for (const l of links) expect([...SEO_PATHS, "/how-it-works", "/methodology", "/pricing", "/privacy", "/terms", "/help"]).toContain(l);
  });
});
