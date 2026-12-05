import { expect, test, type Page } from "@playwright/test";
const open = async (page: Page, url: string) => { await page.goto(url); await page.waitForSelector("html[data-hydrated]"); };

test("subscriptions page, claim draft and phone width", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await open(page, "/subscriptions");
  await expect(page.getByRole("heading", { name: "Zombie radar" })).toBeVisible();
  await page.getByRole("button", { name: /Claim money back/ }).click();
  await page.getByLabel("Company name").fill("ACME Bank");
  await page.getByLabel("Fee", { exact: true }).fill("12.50");
  await expect(page.getByLabel("Claim draft")).toHaveValue(/12\.50/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test("ask your ledger answers with links", async ({ page }) => {
  await open(page, "/dashboard?ask=open%20disputes");
  await expect(page.getByRole("region", { name: "Ask your ledger" })).toContainText("open dispute");
});
