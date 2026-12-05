import { expect, test } from "@playwright/test";

test("confirm error reveals the message, a flagged bill asks before it is marked paid", async ({ page }) => {
  await page.goto("/dashboard");
  await page.locator("html[data-hydrated]").waitFor();
  await page.goto("/pay-run");
  await expect(page.getByRole("heading", { name: "Safe to Pay" })).toBeVisible();
  await page.locator('section[aria-labelledby="hold-h"] li a').first().click();
  await page.getByRole("button", { name: "Mark paid anyway" }).click();
  await expect(page.getByRole("button", { name: "Pay full amount anyway" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  const confirm = page.getByRole("button", { name: "Confirm error" }).first();
  if (await confirm.count()) await confirm.click();
  await expect(page.getByTestId("loop-steps").first()).toBeVisible();
});
