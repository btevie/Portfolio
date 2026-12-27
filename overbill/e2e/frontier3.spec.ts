import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overbill:business-tools", "1")); }); // the advanced tools are off by default

test("forensic mode shows the level-3 frontier card", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/invoices/inv-northwind-7?proof=1");
  await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("button", { name: /Unusual lines and fees/ }).click();
  const panel = page.getByTestId("frontier3-panel");
  for (const title of ["sparse overcharge", "Hawkes", "tail dependence", "hidden creep", "Cheeger", "Stackelberg"]) await expect(panel.getByRole("heading", { name: new RegExp(title) })).toBeVisible();
  await expect(panel).not.toContainText(/NaN|Infinity/);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/frontier3-laptop.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/frontier3-phone.png` });
  expect(errors).toEqual([]);
});

test("the command palette opens the level-3 card, and typed assumptions stay", async ({ page }) => {
  await page.goto("/invoices/inv-northwind-7");
  await page.waitForSelector("html[data-hydrated]");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Type a command").fill("line-pattern checks");
  await expect(page.getByRole("dialog").getByText("Open detailed line-pattern checks")).toBeVisible();
  await page.keyboard.press("Enter");
  const field = page.getByTestId("frontier3-panel").getByLabel(/Your cost to contest/);
  await field.fill("500");
  await expect(page.getByTestId("frontier3-panel")).toContainText("No credible demand");
  await page.reload();
  await page.waitForSelector("html[data-hydrated]");
  // the palette link keeps the card open after a reload, so the typed value is simply still there
  await expect(field).toHaveValue("500");
});
