import { afterEach, describe, expect, it, vi } from "vitest";
import { leakedPassword } from "./breach";

// SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
describe("leaked password check", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("sends only five characters of the hash and matches the rest locally", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => { calls.push(url); return new Response("1E4C9B93F3F0682250B6CF8331B7EE68FD8:42\r\nFFFF:1"); });
    expect(await leakedPassword("password")).toBe(true);
    expect(calls).toEqual(["/api/breach?prefix=5BAA6"]);
  });
  it("ignores padding rows and lets the person carry on when offline", async () => {
    vi.stubGlobal("fetch", async () => new Response("1E4C9B93F3F0682250B6CF8331B7EE68FD8:0"));
    expect(await leakedPassword("password")).toBe(false);
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    expect(await leakedPassword("password")).toBe(false);
  });
});
