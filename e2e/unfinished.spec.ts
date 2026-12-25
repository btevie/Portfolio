import { expect, test, type Page } from "@playwright/test";

const png = (name: string) => ({ name, mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpKIQAAAABJRU5ErkJggg==", "base64") });
const open = async (page: Page) => { await page.goto("/invoices/new"); await page.waitForSelector("html[data-hydrated]"); };

test("two page photos wait and can be read as one bill", async ({ page }) => {
  await open(page);
  await page.getByLabel("Choose invoice files").setInputFiles([png("page-1.png"), png("page-2.png")]);
  await expect(page.getByRole("button", { name: "Read 2 photos as one bill" })).toBeVisible();
});

test("an unfinished bill stays with its open tab, and moves to another only after that tab closes", async ({ context }) => {
  const a = await context.newPage();
  await open(a);
  await a.getByLabel("Choose invoice files").setInputFiles([png("left-behind-1.png"), png("left-behind-2.png")]);
  await expect(a.getByText("left-behind-1.png").first()).toBeVisible();
  await a.waitForTimeout(1500);
  const b = await context.newPage();
  await open(b);
  await b.waitForTimeout(1500);
  await expect(b.getByText("left-behind-1.png")).toHaveCount(0);
  await a.close();
  await b.close();
  const c = await context.newPage();
  await open(c);
  await expect(c.getByText("left-behind-1.png").first()).toBeVisible();
});

test("a scanned PDF is drawn beside the figures to confirm", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const maker = await browser.newPage({ viewport: { width: 900, height: 700 } });
  // A page's worth of lines: with only a few words on it, the reader refuses a page as washed out.
  const items = Array.from({ length: 14 }, (_, n) => `<p>Widget ${n + 1} 1 x 10.00 = 10.00</p>`).join("");
  await maker.setContent(`<body style="font:bold 24px monospace;padding:30px;margin:0;background:#fff;color:#000"><style>p{margin:6px 0}</style><p>Scanfirm BV</p><p>Invoice SF-9</p><p>Date 2026-01-05</p>${items}<p>Total 140.00 EUR</p></body>`);
  const shot = await maker.screenshot();
  await maker.setContent(`<img style="width:100%" src="data:image/png;base64,${shot.toString("base64")}">`);
  const pdf = await maker.pdf({ format: "A4" });
  await maker.close();
  await open(page);
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.getByRole("img", { name: /scan\.pdf/ }).first()).toBeVisible({ timeout: 90_000 });
});
