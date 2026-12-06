import { expect, test } from "@playwright/test";

test("forensic mode shows the level-3 frontier card", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem("overbill.quant-mode", "1"));
  await page.goto("/invoices/inv-northwind-7");
  await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("button", { name: /Forensic: robust PCA/ }).click();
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
  await page.getByLabel("Type a command").fill("robust PCA");
  await page.keyboard.press("Enter");
  const field = page.getByTestId("frontier3-panel").getByLabel(/Your cost to contest/);
  await field.fill("500");
  await expect(page.getByTestId("frontier3-panel")).toContainText("No credible demand");
  await page.reload();
  await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("button", { name: /Forensic: robust PCA/ }).click();
  await expect(field).toHaveValue("500");
});
