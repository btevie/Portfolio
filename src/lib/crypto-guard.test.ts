import { describe, expect, it } from "vitest";
import { CryptoUnavailable, getSubtle } from "./crypto-guard";

describe("getSubtle in an insecure context", () => {
  it("says encryption needs https instead of claiming tampering", () => {
    const insecure = { crypto: { [Symbol.toStringTag]: "Crypto", getRandomValues() {} } };
    expect(() => getSubtle(insecure)).toThrow(CryptoUnavailable);
    expect(() => getSubtle(insecure)).toThrow(/https/);
  });
});
