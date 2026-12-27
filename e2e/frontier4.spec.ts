import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overbill:business-tools", "1")); }); // the advanced tools are off by default

test("forensic mode shows the level-4 frontier card", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/invoices/inv-northwind-7?proof=1");
  await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("button", { name: /What drives the fees/ }).click();
  const panel = page.getByTestId("frontier4-panel");
  for (const title of ["Marchenko", "transfer entropy", "Hurst", "HJB", "Billing regimes", "Stein"]) await expect(panel.getByRole("heading", { name: new RegExp(title) })).toBeVisible();
  await expect(panel).not.toContainText(/NaN|Infinity|undefined/);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/frontier4-laptop.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/frontier4-phone.png` });
  expect(errors).toEqual([]);
});

test("the command palette opens the level-4 card", async ({ page }) => {
  await page.goto("/invoices/inv-northwind-7");
  await page.waitForSelector("html[data-hydrated]");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Type a command").fill("long-term billing");
  await expect(page.getByRole("dialog").getByText("Open long-term billing checks")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("frontier4-panel").getByRole("heading", { name: /Marchenko/ })).toBeVisible();
});
