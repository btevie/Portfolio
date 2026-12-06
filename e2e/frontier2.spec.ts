import { expect, test } from "@playwright/test";

test("forensic mode shows the level-2 frontier card", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/demo"); // seeds the demo data so the invoice below exists in a clean browser
  await page.waitForURL(/dashboard/);
  await page.evaluate(() => localStorage.setItem("overbill.quant-mode", "1"));
  await page.goto("/invoices/inv-northwind-7");
  await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("button", { name: /Level-2 frontier/ }).click();
  const panel = page.getByTestId("frontier2-panel");
  for (const title of ["Lévy lead-lag", "Signature MMD", "conformal interval", "DRO worst-case", "off-martingale", "kernel MMD", "Delta / Gamma"]) await expect(panel.getByRole("heading", { name: new RegExp(title) })).toBeVisible();
  await expect(panel).not.toContainText(/NaN|Infinity/);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/frontier2-laptop.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/frontier2-phone.png` });
  expect(errors).toEqual([]);
});
