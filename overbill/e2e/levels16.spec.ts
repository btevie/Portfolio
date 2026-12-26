import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overbill:business-tools", "1")); }); // the advanced tools are off by default

test("the quant audit drawer shows the level 16-18 checks, closed by default", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/invoices/inv-northwind-7?proof=1");
  await page.waitForSelector("html[data-hydrated]");
  await expect(page.getByTestId("levels16-panel")).toHaveCount(0);
  await page.getByRole("button", { name: /Quant Audit: Levels 16 to 18/ }).click();
  const panel = page.getByTestId("levels16-panel");
  for (const title of ["Billing rhythm", "Other billing names", "Amount digit patterns"]) await expect(panel.getByRole("heading", { name: title })).toBeVisible();
  await expect(panel).not.toContainText(/NaN|Infinity|undefined/);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(errors).toEqual([]);
});
