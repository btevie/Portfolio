import { beforeEach, describe, expect, it } from "vitest";
import { uncertainFieldLabels } from "../evidence";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  (globalThis as unknown as { window: unknown }).window = { localStorage: ls };
});

// A password profile was found with readable data: signing in checked the password but never turned the lock on.
describe("signing in with data still readable", () => {
  const data = JSON.stringify({ note: "NORTHSTAR secret-marker" });

  it("seals it with the password just typed", async () => {
    const vault = await import("./vault-session");
    store.set("overbill:v1", data);
    expect(await vault.sealOnSignIn("correct horse battery", data)).toBe(true);
    expect(store.has("overbill:v1")).toBe(false);
    expect(store.get("overbill:vault")).not.toContain("secret-marker");
    vault.lockVault();
    expect(await vault.unlockVault("correct horse battery")).toBe(data);
    await vault.disableVault(data); // leave the module unlocked and off for the next test
  });

  it("leaves it alone when the person turned the lock off, until they turn it on again", async () => {
    const vault = await import("./vault-session");
    await vault.enableVault("correct horse battery", data);
    await vault.disableVault(data);
    expect(await vault.sealOnSignIn("correct horse battery", data)).toBe(false);
    expect(store.get("overbill:v1")).toBe(data);
    await vault.enableVault("correct horse battery", data);
    expect(vault.lockTurnedOff()).toBe(false);
    await vault.disableVault(data);
  });

  it("does not block sign-in for an old password that is too short to seal with", async () => {
    const vault = await import("./vault-session");
    store.set("overbill:v1", data);
    expect(await vault.sealOnSignIn("short", data)).toBe(false);
    expect(store.get("overbill:v1")).toBe(data);
  });
});

describe("the confirmed-fields summary", () => {
  it("never lists a field that is still blank", () => {
    expect(uncertainFieldLabels({ uncertainFields: ["number", "total", "vendorName"], number: "", total: "153.50", vendorName: "Northstar" })).toEqual(["total", "vendor name"]);
  });
});
