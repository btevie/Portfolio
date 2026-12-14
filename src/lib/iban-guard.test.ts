import { describe, expect, it } from "vitest";
import { ibanChangedVsHistory, ibanDiffPositions, ibanVerifiability, isKnownIbanCountry, isValidIban } from "./iban-guard";

const NL = "NL91ABNA0417164300";
describe("iban-guard country table", () => {
  it("knows many registry countries", () => {
    for (const c of ["AE", "BR", "SA", "TR", "UA", "QA", "KW", "PK", "XK"]) expect(isKnownIbanCountry(`${c}00`)).toBe(true);
    expect(isKnownIbanCountry("ZZ00")).toBe(false);
  });
  it("validates known examples", () => {
    expect(isValidIban("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(isValidIban("SA03 8000 0000 6080 1016 7519")).toBe(true);
    expect(isValidIban("TR33 0006 1005 1978 6457 8413 26")).toBe(true);
    expect(isValidIban("DE89 3704 0044 0532 0130 0")).toBe(false);
  });
  it("flags an unknown country as unverifiable instead of verified", () => {
    // ZZ + check digits chosen so mod-97 holds: brute-force one
    let iban = "";
    for (let c = 2; c < 98 && !iban; c++) { const t = `ZZ${String(c).padStart(2, "0")}ABCD12345678901`; if (isValidIban(t)) iban = t; }
    expect(ibanVerifiability(iban)).toBe("unverifiable-country");
    expect(ibanVerifiability(NL)).toBe("verified");
    expect(ibanVerifiability("NL00ABNA0417164300")).toBe("invalid");
  });
});
describe("ibanChangedVsHistory", () => {
  it("no history means no change", () => expect(ibanChangedVsHistory(NL, []).changed).toBe(false));
  it("same account is unchanged even with spaces", () => expect(ibanChangedVsHistory("NL91 ABNA 0417 1643 00", [NL]).changed).toBe(false));
  it("reports differing positions and look-alike swaps", () => {
    const r = ibanChangedVsHistory("NL91ABNA0417164390", [NL, "DE89370400440532013000"]);
    expect(r.changed).toBe(true); expect(r.closest).toBe(NL); expect(r.diffPositions).toEqual([16]); expect(r.lookAlike).toBe(true);
  });
  it("detects homoglyph input", () => expect(ibanChangedVsHistory("NL91ABNA０417164300", [NL]).homoglyphs).toBe(true));
  it("diff helper counts a longer tail", () => expect(ibanDiffPositions("abc", "abcde")).toEqual([3, 4]));
});
