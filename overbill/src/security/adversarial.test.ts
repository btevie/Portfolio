import { describe, expect, it } from "vitest";
import { decryptBackup, encryptBackup } from "../lib/vault";
import { parseStoredState } from "../lib/data/validate-state";
import { createSeedState } from "../lib/data/seed";

const PASS = "correct horse battery staple 42";
const hostile = ["", "null", "[]", "42", '"x"', "{", "{}", '{"format":1}', "\u0000\u0001", "x".repeat(100_000), "[".repeat(50_000)];

describe("adversarial: backup files", () => {
  it("rejects every malformed container with a safe message, never a crash or hang", async () => {
    for (const h of hostile) await expect(decryptBackup(h, PASS)).rejects.toThrow(/Overbill encrypted backup|Wrong passphrase|newer version/);
  });
  it("rejects wrong-typed fields and a hostile iteration count without honouring it", async () => {
    const f = JSON.parse(await encryptBackup('{"a":1}', PASS));
    for (const patch of [{ salt: 5 }, { iv: [] }, { data: {} }, { salt: "!!!" }, { version: "2" }]) {
      const t0 = Date.now();
      await expect(decryptBackup(JSON.stringify({ ...f, ...patch }), PASS)).rejects.toThrow();
      expect(Date.now() - t0).toBeLessThan(5000);
    }
  });
  it("an out-of-range iteration count falls back to the default, so it cannot be used to stall or weaken the key", async () => {
    const f = JSON.parse(await encryptBackup('{"a":1}', PASS));
    for (const iterations of ["9", -1, 1e12]) expect(await decryptBackup(JSON.stringify({ ...f, iterations }), PASS)).toBe('{"a":1}');
  });
  it("error text never echoes the passphrase or file contents", async () => {
    const f = await encryptBackup('{"secret":"SECRETVALUE"}', PASS);
    const msg = await decryptBackup(f, "another long passphrase 99").catch((e: Error) => e.message);
    expect(msg).not.toContain("SECRETVALUE"); expect(msg).not.toContain("another long");
  });
  it("repeated wrong attempts keep failing closed, and the right one still works", async () => {
    const f = await encryptBackup('{"a":1}', PASS);
    for (let i = 0; i < 5; i++) await expect(decryptBackup(f, `wrong passphrase number ${i}`)).rejects.toThrow();
    expect(await decryptBackup(f, PASS)).toBe('{"a":1}');
  }, 30_000);
});

describe("adversarial: restored state", () => {
  const seed = createSeedState();
  it("hostile top levels and prototype keys never throw or pollute", () => {
    for (const h of hostile) expect(() => parseStoredState(h)).not.toThrow();
    const r = parseStoredState(`{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},"version":1,"user":${JSON.stringify(seed.user)},"vendors":[],"invoices":[],"contractRates":[],"recovery":[]}`);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(r === null || (r.state as unknown as Record<string, unknown>).polluted === undefined).toBe(true);
  });
  it("script markup and absurd numbers in text fields stay inert data, amounts stay exact", () => {
    const inv = { ...seed.invoices[0], vendorName: "<img src=x onerror=alert(1)>", number: "<script>1</script>", total: "1e999" };
    const r = parseStoredState(JSON.stringify({ ...seed, invoices: [inv, seed.invoices[1]] }))!;
    expect(r.state.invoices.find((i) => i.total === "1e999")).toBeUndefined();
    expect(r.state.invoices.map((i) => i.total)).toContain(seed.invoices[1].total);
  });
});
