import { describe, expect, it } from "vitest";
import { receiver, sendFile, type ChannelLike } from "./transfer";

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
});
