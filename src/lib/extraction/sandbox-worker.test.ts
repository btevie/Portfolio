import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("sandbox parser runs in a worker", () => {
  it("the built bundle embeds the worker source and starts it from a blob: URL", () => {
    const js = readFileSync("public/sandbox/parser.js", "utf8");
    expect(js).toMatch(/createObjectURL/);
    expect(js).toMatch(/new Worker\(/);
    expect(js).not.toMatch(/__PARSER_WORKER_SRC__/); // replaced at build time, never left as a free variable
  });
  it("the sandbox page may start blob workers and nothing else", () => {
    const cfg = readFileSync("next.config.ts", "utf8");
    expect(cfg).toMatch(/default-src 'none'; script-src 'self'; worker-src blob:;/);
    expect(cfg).not.toMatch(/connect-src[^"]*sandbox/);
  });
  it("a worker that fails after starting is an error, not a retry on the frame's own thread", () => {
    const src = readFileSync("src/lib/extraction/sandbox-entry.ts", "utf8");
    expect(src).toMatch(/w\.onerror = \(\) => \{ done\(\); reject/);
  });
});
