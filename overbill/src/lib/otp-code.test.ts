import { describe, expect, it } from "vitest";
import { cleanOtp, otpLooksComplete } from "./otp-code";

describe("cleanOtp", () => {
  it("accepts the shapes authenticator apps and Messages produce", () => {
    expect(cleanOtp("123456")).toBe("123456");
    expect(cleanOtp(" 123 456 ")).toBe("123456");
    expect(cleanOtp("123\u00A0456")).toBe("123456");
    expect(cleanOtp("123-456")).toBe("123456");
    expect(cleanOtp("Your code is 123 456. Do not share it.")).toBe("123456");
    expect(cleanOtp("\u200B123456\u200B")).toBe("123456");
  });
  it("leaves a recovery code as a recovery code", () => {
    expect(cleanOtp("ABCDE-12345")).toBe("abcde-12345");
    expect(cleanOtp(" abcde-12345 ")).toBe("abcde-12345");
    expect(otpLooksComplete(cleanOtp("ABCDE-12345"))).toBe(true);
  });
  it("does not invent a code from the middle of a longer number", () => {
    expect(cleanOtp("12345678")).toBe("12345678");
    expect(otpLooksComplete("12345678")).toBe(false);
    expect(otpLooksComplete("12345")).toBe(false);
    expect(otpLooksComplete(cleanOtp("123 456"))).toBe(true);
  });
});
