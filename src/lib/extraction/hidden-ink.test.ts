// @vitest-environment node
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { scanOperators } from "./text-layer-guard";

/** A real PDF with black, white and invisible-mode figures, run through pdf.js itself, so the operator shapes are the real ones. */
function pdf(): Uint8Array {
  const stream = "BT /F1 12 Tf 50 700 Td (Total 100,00) Tj ET\n1 g\nBT /F1 12 Tf 50 650 Td (Total 900,00) Tj ET\n0 g\nBT 3 Tr /F1 12 Tf 50 600 Td (Hidden 500,00) Tj ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n"; const off: number[] = [];
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return new TextEncoder().encode(out);
}
describe("hidden ink in a real PDF", () => {
  it.skipIf(!existsSync("node_modules/pdfjs-dist/legacy/build/pdf.mjs"))("finds the white and the invisible figure and not the black one", async () => {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const doc = await pdfjs.getDocument({ data: pdf(), isEvalSupported: false, useSystemFonts: true } as Parameters<typeof pdfjs.getDocument>[0]).promise;
    const o = await (await doc.getPage(1)).getOperatorList(), { OPS } = pdfjs;
    const r = scanOperators(1, o.fnArray, o.argsArray, { save: OPS.save, restore: OPS.restore, setFillRGBColor: OPS.setFillRGBColor, setTextRenderingMode: OPS.setTextRenderingMode, showText: OPS.showText, showSpacedText: OPS.showSpacedText, nextLineShowText: OPS.nextLineShowText, nextLineSetSpacingShowText: OPS.nextLineSetSpacingShowText });
    expect(r.map((x) => x.text)).toEqual(["Total 900,00", "Hidden 500,00"]);
  });
});
