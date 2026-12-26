// @vitest-environment node
import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { extractInvoice } from "./index";

// The app points pdf.js at a worker file the browser serves. Node needs the legacy build, which finds its own.
vi.mock("pdfjs-dist", async () => ({ ...(await import("pdfjs-dist/legacy/build/pdf.mjs")), GlobalWorkerOptions: {} }));

/** A real PDF whose font maps one byte to the given character, so the text layer carries it the way a crafted bill would. */
function pdf(hidden: string): ArrayBuffer {
  const lines = ["Vendor: Northwind Hosting", "Invoice number: INV-7", "Invoice date: 2026-11-01", "Due date: 2026-11-15", `Payee: Northwind${hidden ? "\\001" : ""} BV`, "Hosting 100.00", "Total EUR 100.00"];
  const stream = lines.map((l, i) => `BT /F1 12 Tf 50 ${700 - i * 20} Td (${l}) Tj ET`).join("\n");
  const hex = [...(hidden || "x")].flatMap((c) => Array.from({ length: c.length }, (_, i) => c.charCodeAt(i).toString(16).padStart(4, "0"))).join("");
  const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /T def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <01> <${hex}> endbfchar 1 beginbfrange <20> <7E> <0020> endbfrange endcmap CMapName currentdict /CMap defineresource pop end end`;
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 6 0 R >>", `<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream`];
  let out = "%PDF-1.4\n"; const off: number[] = [];
  objs.forEach((o, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${off.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return new TextEncoder().encode(out).buffer as ArrayBuffer;
}
const read = (hidden: string) => extractInvoice({ kind: "file", name: "bill.pdf", type: "application/pdf", size: 1000, data: pdf(hidden) }, { defaultCurrency: "EUR" });

describe.skipIf(!existsSync("node_modules/pdfjs-dist"))("hidden text in a PDF", () => {
  it.each(["\u202E", "\u{E0041}"])("is flagged for a check and never reaches the bill (%j)", async (c) => {
    const r = await read(c);
    expect(r.notes?.join(" ")).toContain("hidden characters");
    expect(r.rawText).not.toContain(c);
    expect(r.lowConfidence).toContain("total");
  });
  it("says nothing about an ordinary PDF", async () => expect((await read("")).notes?.join(" ") ?? "").not.toContain("hidden"));
});
