import { afterEach, describe, expect, it, vi } from "vitest";
import { egressVerdict, installEgressFirewall, setMedicalEgressLock } from "./security-firewall";

const ctx = { origin: "https://app.test" };
const MEDICAL = "Patient CPT 99213 Ziekenhuis eigen risico declaratie huisarts";

function rootWith() {
  const sent: unknown[] = [];
  class XHR { open() { return undefined; } send(b?: unknown) { sent.push(b); } }
  const calls: unknown[] = [];
  const root = { fetch: vi.fn(async (...a: unknown[]) => { calls.push(a); return new Response("ok"); }), XMLHttpRequest: XHR, location: { origin: ctx.origin } };
  installEgressFirewall(root as never);
  return { root, sent, calls, XHR };
}

afterEach(() => setMedicalEgressLock(false));

describe("egress verdict: bodies the guard cannot read", () => {
  it("refuses a non-text body to Ollama, but allows text and same-origin", () => {
    expect(egressVerdict("http://localhost:11434/v1", new Blob(["x"]), ctx)).toMatch(/cannot be inspected/);
    expect(egressVerdict("http://localhost:11434/v1", "hello", ctx)).toBeNull();
    expect(egressVerdict("/api/x", new Blob(["x"]), ctx)).toBeNull();
  });
});

describe("fetch guard reads a Request's own body", () => {
  it("blocks a medical body carried by a Request object, and lets a harmless one through", async () => {
    const { root } = rootWith();
    const bad = new Request("http://localhost:11434/v1", { method: "POST", body: MEDICAL });
    await expect(root.fetch(bad)).rejects.toThrow(/SECURITY_EGRESS_BLOCKED/);
    const ok = new Request("http://localhost:11434/v1", { method: "POST", body: "hello there" });
    await expect(root.fetch(ok)).resolves.toBeInstanceOf(Response);
  });
});

describe("XHR guard re-checks at send", () => {
  it("opens while unlocked, then refuses to send once the medical lock is on", () => {
    const { root } = rootWith();
    const x = new (root.XMLHttpRequest as unknown as new () => { open(m: string, u: string): void; send(b?: unknown): void })();
    x.open("POST", "http://localhost:11434/v1");
    setMedicalEgressLock(true);
    expect(() => x.send("anything")).toThrow(/SECURITY_EGRESS_BLOCKED/);
  });
  it("refuses medical text at send even without the lock", () => {
    const { root, sent } = rootWith();
    const x = new (root.XMLHttpRequest as unknown as new () => { open(m: string, u: string): void; send(b?: unknown): void })();
    x.open("POST", "http://localhost:11434/v1");
    expect(() => x.send(MEDICAL)).toThrow(/SECURITY_EGRESS_BLOCKED/);
    expect(sent).toEqual([]);
  });
});
