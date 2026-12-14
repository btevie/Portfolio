import { describe, expect, it } from "vitest";
import { packDescription, unpackDescription } from "./signal";

describe("pairing code limits", () => {
  it("round-trips a normal description", async () => {
    const sdp = "v=0\r\n" + "a=candidate:1 1 udp 1 192.168.0.2 5000 typ host\r\n".repeat(5);
    const back = await unpackDescription(await packDescription({ type: "offer", sdp }));
    expect(back).toEqual({ type: "offer", sdp });
  });

  it("refuses a small code that would inflate to a huge payload (gzip bomb)", async () => {
    const huge = JSON.stringify({ t: "o", s: "v=0" + "A".repeat(6_000_000) });
    const gz = new Response(new Blob([huge]).stream().pipeThrough(new CompressionStream("gzip")));
    const bytes = new Uint8Array(await gz.arrayBuffer());
    let bin = ""; for (const b of bytes) bin += String.fromCharCode(b);
    const code = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(code.length).toBeLessThan(12_000);
    await expect(unpackDescription(code)).rejects.toThrow(/not a valid pairing code/);
  });
});
