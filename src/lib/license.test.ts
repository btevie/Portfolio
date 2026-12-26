import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { describe, expect, it } from "vitest";
import { planAllows, REASON_TEXT, verifyLicense } from "./license";

const make = (...a: string[]) => execFileSync("node", ["scripts/make-license.mjs", ...a], { encoding: "utf8" }).trim();

// Signing needs the private key, which is never in the repository, so these tests run only on a machine that has it.
const signing = it.skipIf(!existsSync(process.env.OVERBILL_LICENSE_KEY_FILE ?? `${homedir()}/.overbill-secrets/license-private.pem`));

describe("licence keys", () => {
  signing("accepts a signed pro key and reads its plan", async () => {
    const r = await verifyLicense(make("pro", "--name", "Test"));
    expect(r.ok && r.license.plan).toBe("pro");
  });
  signing("accepts a practice key", async () => { expect((await verifyLicense(make("practice"))).ok).toBe(true); });
  signing("rejects an edited payload", async () => {
    const [h, , s] = make("pro").split(".");
    const forged = Buffer.from(JSON.stringify({ v: 1, plan: "practice", id: "x", issued: "2026-01-01" })).toString("base64url");
    expect(await verifyLicense(`${h}.${forged}.${s}`)).toEqual({ ok: false, reason: "signature" });
  });
  it("rejects garbage and truncated keys", async () => {
    for (const k of ["", "hello", "OB1.a.b", "OB1..", "XX1.a.b", "OB1." + "a".repeat(3000) + ".b"]) expect((await verifyLicense(k)).ok, k.slice(0, 10)).toBe(false);
  });
  signing("rejects a key signed by someone else", async () => {
    expect(await verifyLicense(make("pro"), new Date(), "A".repeat(43))).toMatchObject({ ok: false });
  });
  signing("honours expiry", async () => {
    const k = make("pro", "--days", "30");
    expect((await verifyLicense(k)).ok).toBe(true);
    expect(await verifyLicense(k, new Date(Date.now() + 40 * 864e5))).toEqual({ ok: false, reason: "expired" });
  });
  signing("a practice key lasts a year by default, through its last day; pro does not expire", async () => {
    const r = await verifyLicense(make("practice"));
    if (!r.ok || !r.license.exp) throw new Error("practice key has no expiry");
    expect((Date.parse(r.license.exp) - Date.parse(r.license.issued)) / 864e5).toBe(365);
    const key = make("practice");
    expect((await verifyLicense(key, new Date(`${r.license.exp}T23:59:00Z`))).ok).toBe(true);
    expect((await verifyLicense(key, new Date(Date.parse(r.license.exp) + 864e5))).ok).toBe(false);
    const pro = await verifyLicense(make("pro"));
    expect(pro.ok && pro.license.exp).toBeUndefined();
  });
  signing("refuses a mistyped --days instead of making an endless key", () => {
    for (const d of ["abc", "0", "-5", "1.5"]) expect(() => make("practice", "--days", d), d).toThrow();
  });
  it("free plan gets no paid features; pro gets them", () => {
    expect(planAllows("free", "dispute-send")).toBe(false);
    expect(planAllows("pro", "bank-track")).toBe(true);
    for (const f of ["part-pay", "line-decide", "forensics", "business-tools", "outlook"] as const) expect([planAllows("free", f), planAllows("pro", f)], f).toEqual([false, true]);
    expect(Object.keys(REASON_TEXT)).toHaveLength(4);
  });
});
