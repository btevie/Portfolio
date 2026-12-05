import { describe, expect, it } from "vitest";
import { MAX_FILES_PER_SESSION, receiver, sendFile, sniffImageType, type ChannelLike } from "./transfer";

function pair() {
  let onMsg: (d: unknown) => void = () => {};
  const ch: ChannelLike = { readyState: "open", bufferedAmount: 0, bufferedAmountLowThreshold: 0, send: (d) => onMsg(d), addEventListener: () => {} };
  return { ch, set: (f: (d: unknown) => void) => { onMsg = f; } };
}

describe("phone transfer", () => {
  it("round-trips an image", async () => {
    const { ch, set } = pair();
    const got: File[] = [];
    set(receiver((f) => got.push(f), () => {}));
    const bytes = new Uint8Array(40_000).map((_, i) => i % 251);
    bytes.set([0xff, 0xd8, 0xff, 0xe0]);
    await sendFile(ch, new Blob([bytes], { type: "image/jpeg" }), "a.jpg");
    expect(got).toHaveLength(1);
    expect(got[0].size).toBe(40_000);
    expect(new Uint8Array(await got[0].arrayBuffer())[1000]).toBe(1000 % 251);
  });
  it("rejects non-images", async () => {
    const { ch, set } = pair();
    const errs: string[] = [];
    set(receiver(() => { throw new Error("no"); }, (m) => errs.push(m)));
    await sendFile(ch, new Blob(["x"], { type: "application/x-msdownload" }), "evil.exe");
    expect(errs).toHaveLength(1);
  });
  it("detects truncation", () => {
    const errs: string[] = [];
    const h = receiver(() => { throw new Error("no"); }, (m) => errs.push(m));
    h(JSON.stringify({ k: "file", name: "a.png", type: "image/png", size: 10 })); h(new ArrayBuffer(4)); h(JSON.stringify({ k: "end" }));
    expect(errs[0]).toMatch(/incomplete/);
  });
  it("rejects bytes that do not match the declared image type", async () => {
    const { ch, set } = pair();
    const errs: string[] = [];
    set(receiver(() => { throw new Error("no"); }, (m) => errs.push(m)));
    await sendFile(ch, new Blob([new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0])], { type: "image/png" }), "evil.png");
    expect(errs[0]).toMatch(/did not match/);
  });
  it("sniffs PNG, JPEG, WebP and PDF", () => {
    expect(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff]))).toBe("image/jpeg");
    expect(sniffImageType(new TextEncoder().encode("RIFF\0\0\0\0WEBP"))).toBe("image/webp");
    expect(sniffImageType(new TextEncoder().encode("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffImageType(new Uint8Array([1, 2, 3]))).toBeNull();
  });
  it("caps the number of files per session", async () => {
    const { ch, set } = pair();
    const got: File[] = []; const errs: string[] = [];
    set(receiver((f) => got.push(f), (m) => errs.push(m)));
    for (let i = 0; i < MAX_FILES_PER_SESSION + 2; i++) await sendFile(ch, new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1])], { type: "image/jpeg" }), "a.jpg");
    expect(got).toHaveLength(MAX_FILES_PER_SESSION);
    expect(errs.some((e) => /Too many/.test(e))).toBe(true);
  });
});
