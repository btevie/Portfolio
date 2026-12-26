import { expect, test, type Page } from "@playwright/test";

const open = async (page: Page) => { await page.goto("/invoices/new"); await page.waitForSelector("html[data-hydrated]"); };
const add = (page: Page, name: string, mimeType: string, buffer: Buffer) => page.getByLabel("Choose invoice files").setInputFiles([{ name, mimeType, buffer }]);
const BILL = ["Northwind Hosting", "Invoice number: NW-4471", "Invoice date: 2026-11-03", "Server rental 120.00", "Backup addon 30.00", "Total EUR 150.00"];

/** A picture of the bill, drawn in the browser. */
async function picture(page: Page, o: { w: number; h: number; ink: string; size: number; type: string }) {
  const url = await page.evaluate(({ o, lines }) => {
    const c = document.createElement("canvas"); c.width = o.w; c.height = o.h;
    const x = c.getContext("2d")!;
    x.fillStyle = "#fff"; x.fillRect(0, 0, o.w, o.h);
    x.fillStyle = o.ink; x.font = `bold ${o.size}px Arial`;
    lines.forEach((l, i) => x.fillText(l, o.size, o.size * (2 + i * 2)));
    return c.toDataURL(o.type, 0.95);
  }, { o, lines: BILL });
  return Buffer.from(url.split(",")[1], "base64");
}

/** The smallest PDF that says what each test needs: text pages, empty pages, a scanned picture, and its own dates. */
function pdf(pages: ({ text: string[] } | { jpeg: Buffer; w: number; h: number } | { empty: true })[], info = "") {
  const objects: Buffer[] = [], put = (body: string | Buffer) => objects.push(Buffer.from(body));
  const kids: number[] = [];
  put("<< /Type /Catalog /Pages 2 0 R >>"); put(""); put("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const stream = (dict: string, data: Buffer) => { put(Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`), data, Buffer.from("\nendstream")])); return objects.length; };
  for (const p of pages) {
    let resources = "<< /Font << /F1 3 0 R >> >>", content = "";
    if ("text" in p) content = p.text.map((l, i) => `BT /F1 12 Tf 60 ${740 - i * 24} Td (${l}) Tj ET`).join("\n");
    if ("jpeg" in p) {
      const image = stream(`/Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, p.jpeg);
      resources = `<< /XObject << /Im0 ${image} 0 R >> >>`; content = "q 612 0 0 792 0 0 cm /Im0 Do Q";
    }
    const body = stream("", Buffer.from(content));
    put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources ${resources} /Contents ${body} 0 R >>`);
    kids.push(objects.length);
  }
  objects[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`);
  if (info) put(`<< ${info} >>`);
  let out = Buffer.from("%PDF-1.6\n");
  const at = objects.map((o, i) => { const here = out.length; out = Buffer.concat([out, Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from("\nendobj\n")]); return here; });
  const xref = out.length;
  return Buffer.concat([out, Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${info ? ` /Info ${objects.length} 0 R` : ""} >>\nstartxref\n${xref}\n%%EOF`)]);
}

test.describe.configure({ timeout: 180_000 });

test("a tiny picture asks for a retake", async ({ page }) => {
  await open(page);
  await add(page, "tiny.png", "image/png", await picture(page, { w: 360, h: 300, ink: "#000", size: 16, type: "image/png" }));
  await expect(page.getByText(/Retake needed/).first()).toBeVisible({ timeout: 120_000 });
});

test("a faint photo is read and held for review", async ({ page }) => {
  await open(page);
  await add(page, "faint.png", "image/png", await picture(page, { w: 1400, h: 1100, ink: "#c4c4c4", size: 56, type: "image/png" }));
  await expect(page.getByText(/Held for review.*print is faint/).first()).toBeVisible({ timeout: 120_000 });
});

test("a low-resolution scan is held, with its real DPI", async ({ page }) => {
  await open(page);
  const jpeg = await picture(page, { w: 612, h: 792, ink: "#000", size: 24, type: "image/jpeg" });
  await add(page, "scan.pdf", "application/pdf", pdf([{ jpeg, w: 612, h: 792 }]));
  await expect(page.getByText(/only about 72 DPI/).first()).toBeVisible({ timeout: 120_000 });
});

test("an unread page holds the bill, and a later edit is only advice", async ({ page }) => {
  await open(page);
  await add(page, "edited.pdf", "application/pdf", pdf([{ text: BILL }, { empty: true }], "/CreationDate (D:20261101000000) /ModDate (D:20261120000000)"));
  await expect(page.getByText(/page 2 has no selectable text/).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("advisories")).toContainText("19 days after it was made");
});
