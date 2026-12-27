import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overbill:business-tools", "1")); }); // the advanced tools are off by default

test("the Level 5 to 8 audit drawer shows plain verdicts first, at laptop and phone width", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/invoices/inv-northwind-7?proof=1");
  await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("button", { name: /Long-term risk/ }).click();
  const panel = page.getByTestId("levels58-panel");
  for (const level of [5, 6, 7, 8]) await expect(panel.getByRole("heading", { name: new RegExp(`Level ${level}`) })).toBeVisible();
  await expect(panel).not.toContainText(/NaN|Infinity|undefined/);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/levels58-laptop.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/levels58-phone.png` });
  expect(errors).toEqual([]);
});
