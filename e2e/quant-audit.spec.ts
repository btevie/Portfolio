import { expect, test } from "@playwright/test";

test("all checks run in a worker, show proofs, and are served from the cache the second time", async ({ page }) => {
  const errors: string[] = [], workers: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("worker", (w) => workers.push(w.url()));
  const run = async () => {
    await page.goto("/invoices/inv-northwind-7?proof=1");
    await page.waitForSelector("html[data-hydrated]");
    await page.getByRole("button", { name: /All checks in plain words/ }).click();
    const panel = page.getByTestId("audit-summary");
    await expect(panel.getByRole("heading").first()).toBeVisible({ timeout: 30_000 });
    return panel;
  };
  const panel = await run();
  await expect(panel).not.toContainText(/could not run|NaN/);
  await panel.getByText(/Technical proof/).first().click();
  await expect(panel.locator("pre").first()).toBeVisible();
  expect(workers.some((u) => /quant/.test(u)), workers.join("\n")).toBe(true);
  const stored = await page.evaluate(() => localStorage.getItem("overbill:quant-cache"));
  expect(stored).toContain('"invoiceId":"inv-northwind-7"');
  expect(stored).not.toContain('"status":"error"');
  await run();
  expect(await page.evaluate(() => localStorage.getItem("overbill:quant-cache"))).toBe(stored);
  if (process.env.SHOTS) await page.getByTestId("audit-summary").screenshot({ path: `${process.env.SHOTS}/audit-laptop.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/audit-phone.png` });
  expect(errors).toEqual([]);
});
