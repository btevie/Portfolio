import { expect, test } from "@playwright/test";

test("advanced tools are hidden until switched on in Settings", async ({ page }) => {
  await page.goto("/disputes"); await page.waitForSelector("html[data-hydrated]");
  const link = page.getByRole("link", { name: "Check quotes and statements" });
  await expect(link).toHaveCount(0);
  await page.goto("/settings?tab=account");
  await page.getByRole("switch", { name: "Business tools" }).click();
  await page.goto("/disputes");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(link).toBeVisible();
});
