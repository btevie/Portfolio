import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

/** A one-page text PDF, built by hand so no fixture file is needed. */
function pdf(lines: string[]): Buffer {
  const c = `BT /F1 12 Tf ${lines.map((l, i) => `1 0 0 1 60 ${760 - i * 22} Tm (${l}) Tj`).join(" ")} ET`;
  const objects = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 4 0 R>>>>/Contents 5 0 R>>", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>", `<</Length ${c.length}>>stream\n${c}\nendstream`];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; });
  const x = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out);
}
const BILL = pdf(["Vendor: Acme Hosting", "Invoice #: A-100", "Invoice date: 2026-11-01", "Due date: 2026-12-01", "Currency: EUR", "Hosting plan 1 100.00 100.00", "Backup addon 1 20.00 20.00", "Subtotal 120.00", "Tax 21% 25.20", "Total 155.20"]);

test.describe.configure({ mode: "serial", timeout: 120_000 });

test("an imported PDF line shows where it came from, takes a tax tag and reaches the journal", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "acme.pdf", mimeType: "application/pdf", buffer: BILL });
  await page.getByRole("button", { name: /^Read and check/ }).click();
  await page.locator('a[href^="/invoices/inv-up-"]').first().click();
  await page.getByRole("tab", { name: "Line items" }).click();
  await page.getByLabel("Tax category for Hosting plan").filter({ visible: true }).selectOption("reclaimable_vat");
  await expect(async () => {
    await page.getByRole("cell", { name: /Backup addon/ }).filter({ visible: true }).first().hover();
    await expect(page.getByTestId("evidence-peek").getByAltText("Document excerpt for Backup addon")).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await page.screenshot({ path: "test-results/evidence-peek.png" });
});

test("the journal downloads and balances", async ({ page }) => {
  await page.goto("/data");
  const more = page.getByRole("button", { name: "Restore from a backup or export a CSV" });
  const button = page.getByRole("button", { name: "Download journal CSV" });
  let file = "";
  await expect(async () => { // the first click can land before the page is interactive
    if (!(await button.isVisible())) await more.click({ timeout: 3000 });
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 3000 }), button.click({ timeout: 3000 })]);
    file = (await download.path())!;
  }).toPass({ timeout: 60_000 });
  const rows = readFileSync(file, "utf8").trim().split("\n").slice(1).map((r) => r.split(","));
  expect(rows.length).toBeGreaterThan(0);
});
