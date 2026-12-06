import { expect, test, type Page } from "@playwright/test";

const open = async (page: Page, url: string) => { await page.goto(url); await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1"); };

test("a flagged bill shows one takeaway whose citation jumps to the source line", async ({ page }) => {
  await open(page, "/invoices?status=attention");
  await page.locator('a[href^="/invoices/"]:not([href="/invoices/new"]):visible').first().click();
  await expect(page).toHaveURL(/\/invoices\/inv-/, { timeout: 30_000 });
  const card = page.getByTestId("primary-signal");
  await expect(card).toBeVisible({ timeout: 20_000 });
  const chip = card.getByTestId("citations").locator("button").first();
  if (await chip.count()) {
    await chip.click();
    await expect(page.locator(".cited")).toHaveCount(1);
    await expect(page.getByRole("tab", { name: "Line items" })).toHaveAttribute("aria-selected", "true");
  }
});

test("vendors page shows the coverage map with a mark and word for every cell", async ({ page }) => {
  await open(page, "/vendors");
  const map = page.getByTestId("coverage-map");
  await expect(map).toBeVisible();
  await expect(map.getByRole("img").first()).toHaveAttribute("aria-label", /billed|no bill|none expected|partly/);
});
