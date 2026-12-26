import { expect, test } from "@playwright/test";

test("a large text PDF is read a second time from the page, and an honest one is not sent to review for it", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const maker = await browser.newPage();
  const items = Array.from({ length: 12 }, (_, n) => `<p>Widget ${n + 1} 1 x 250.00 = 250.00</p>`).join("");
  await maker.setContent(`<body style="font:bold 20px monospace;padding:30px"><style>p{margin:8px 0}</style><p>Scanfirm BV</p><p>Invoice SF-10</p><p>Date 2026-01-05</p>${items}<p>Total 3000.00 EUR</p></body>`);
  const pdf = await maker.pdf({ format: "A4" });
  await maker.close();
  let ocr = false;
  page.on("request", (r) => { if (r.url().includes("/ocr/")) ocr = true; });
  page.context().on("request", (r) => { if (r.url().includes("/ocr/")) ocr = true; });
  await page.goto("/invoices/new");
  await page.waitForSelector("html[data-hydrated]");
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "large.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.getByText(/Scanfirm|A few details are unclear/).first()).toBeVisible({ timeout: 120_000 });
  expect(ocr).toBe(true);
  await expect(page.getByText(/second reading of the page/)).toHaveCount(0);
});
