import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";

const readme = readFileSync("README.md", "utf8");
const csp = (env: Record<string, string | undefined> = {}) => {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) { saved[k] = process.env[k]; if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  try { return proxy(new NextRequest("http://localhost:3000/")).headers.get("Content-Security-Policy")!; }
  finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
};

describe("README security claims match src/proxy.ts", () => {
  it("what the README says the CSP contains is really in it", () => {
    const c = csp();
    for (const d of ["'strict-dynamic'", "'nonce-", "object-src 'none'", "frame-ancestors 'none'"]) { expect(c).toContain(d); expect(readme).toContain(d.replace(/'nonce-/, "nonce")); }
    expect(readme).toMatch(/Trusted Types/i);
    expect(readme).not.toMatch(/allows `'unsafe-inline'` scripts/);
  });
  it("local AI endpoint is documented and gated", () => {
    expect(readme).toContain("/api/ai-audit");
    expect(readme).toContain("OVERBILL_LOCAL_AI");
    expect(csp({ OVERBILL_LOCAL_AI: "1" })).toContain("localhost:11434");
  });
  it("README does not claim the password is unchecked", () => expect(readme).not.toMatch(/never stored or checked/));
});
