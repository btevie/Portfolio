/** The whole path from two reads of one photo that disagree to the question put to the person. Only the text reader and the image filters are stood in for. */
import { describe, expect, it, vi } from "vitest";

const reads = [["Northwind Hosting", "Invoice number: NW-9", "Hosting 37.80", "Support 80.00", "Total 117.50"], ["Northwind Hosting", "Invoice number: NW-9", "Hosting 37.50", "Support 80.00", "Total 117.50"]];
let pass = 0;
vi.mock("tesseract.js", () => ({
  PSM: { SINGLE_BLOCK: "6", AUTO: "3" },
  createWorker: async () => ({
    setParameters: async () => {},
    terminate: async () => {},
    recognize: async () => {
      const rows = reads[pass++ % reads.length];
      const lines = rows.map((r, i) => ({ words: r.split(" ").map((text, j) => ({ text, confidence: 90, bbox: { x0: j * 100, x1: j * 100 + 80, y0: i * 30, y1: i * 30 + 20 } })) }));
      return { data: { text: rows.join("\n"), blocks: [{ paragraphs: [{ lines }] }] } };
    },
  }),
}));
vi.mock("./strip-exif", () => ({ stripImageMetadata: async (b: Blob) => b }));
vi.mock("./vision-preprocess", () => ({
  VisionRejected: class extends Error {},
  preprocessForOcr: async () => ({ passes: [{ label: "A", blob: new Blob() }, { label: "B", blob: new Blob() }], triage: { contrast: 80 }, skew: 0, scale: 1, width: 1200, height: 1600, warnings: [] }),
}));

const { extractInvoice } = await import("./index");

describe("two reads of a photo that disagree", () => {
  it("names the row for the person and asks them to confirm the total", async () => {
    const got = await extractInvoice({ kind: "file", name: "bill.png", type: "image/png", size: 4, data: new ArrayBuffer(4) }, { defaultCurrency: "EUR" });
    expect(got.notes?.some((n) => /Two reads of the image disagree on the amount in "Hosting 37\.[58]0"/.test(n))).toBe(true);
    expect(got.lowConfidence).toContain("total");
    expect(got.lines.map((l) => l.total)).not.toContain("37.65"); // never an average of the two
  });
});
