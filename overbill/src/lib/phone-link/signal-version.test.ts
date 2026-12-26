import { describe, expect, it } from "vitest";
import { packDescription, unpackDescription, PROTOCOL } from "./signal";

const coded = async (v?: number) => {
  const json = JSON.stringify({ t: "o", s: "v=0\r\n", v });
  const bytes = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
  return Buffer.from(bytes).toString("base64url");
};

describe("pairing code version", () => {
  it("reads a code from the same version", async () => expect((await unpackDescription(await packDescription({ type: "offer", sdp: "v=0\r\n" }))).type).toBe("offer"));
  it("says the other page is old when its code has no version", async () => await expect(unpackDescription(await coded())).rejects.toMatchObject({ stale: "there" }));
  it("says this page is old when the code is newer", async () => await expect(unpackDescription(await coded(PROTOCOL + 1))).rejects.toMatchObject({ stale: "here" }));
});
