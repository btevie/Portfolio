import { describe, expect, it } from "vitest";
import { KeyStore } from "./key-store";

const spec = { kind: "pbkdf2" as const, secret: "correct horse battery", salt: new Uint8Array(16).fill(7), iterations: 1000 };

describe("KeyStore.clear during a derivation", () => {
  it("discards a key that finishes deriving after the session was cleared", async () => {
    const ks = new KeyStore();
    const pending = ks.derive({ ...spec });
    ks.clear();
    await expect(pending).rejects.toThrow(/locked/);
    expect(ks.has(1)).toBe(false);
  });
  it("still derives normally, and a later clear drops the key", async () => {
    const ks = new KeyStore();
    const h = await ks.derive({ ...spec });
    const { iv, data } = await ks.encrypt(h, "hello", null);
    expect(await ks.decrypt(h, iv, data, null)).toBe("hello");
    ks.clear();
    await expect(ks.decrypt(h, iv, data, null)).rejects.toThrow(/locked/);
  });
});
