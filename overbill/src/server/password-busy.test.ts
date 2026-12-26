// @vitest-environment node
import { expect, it, vi } from "vitest";

const held: (() => void)[] = [];
vi.mock("node:crypto", async (original) => ({
  ...(await original<typeof import("node:crypto")>()),
  argon2: (_alg: string, _p: object, cb: (e: Error | null, out: Buffer) => void) => { held.push(() => cb(null, Buffer.alloc(32))); },
}));
process.env.OVERBILL_AUTH_SECRET = "test-only-Kd8#pQ2vRm7Lz4Wn9Xc3Tb6Yh1Jf5Ga";

it("does not remember a dummy hash that was refused because the server was busy", async () => {
  const { Busy, dummyHash, hashPassword } = await import("./password");
  let left = 68; // 4 running and 64 waiting
  const all = Array.from({ length: left }, () => hashPassword("x").finally(() => { left--; }));
  await expect(dummyHash()).rejects.toBeInstanceOf(Busy);
  while (left) { held.shift()?.(); await new Promise((r) => setTimeout(r)); }
  await Promise.all(all);
  const later = dummyHash();
  await vi.waitFor(() => expect(held).toHaveLength(1));
  held.shift()!();
  await expect(later).resolves.toMatch(/^\$argon2id\$/);
});
