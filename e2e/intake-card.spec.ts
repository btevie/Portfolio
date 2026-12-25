import { expect, test } from "@playwright/test";

test("four taps lead to the paste box and do not come back", async ({ page }) => {
  await page.goto("/invoices/new");
  const card = page.getByTestId("intake-card");
  await card.getByRole("button", { name: "Not sure" }).click();
  await expect(card.getByRole("status")).toContainText("if you have both");
  await card.getByRole("button", { name: "Meant to" }).click();
  await card.getByRole("button", { name: "In writing" }).click();
  await card.getByRole("button", { name: "In my email" }).click();
  await expect(card).toContainText("paste it right here");
  await expect(page.locator("#paste")).toBeFocused();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Check a bill" })).toBeVisible();
  await expect(card).toHaveCount(0);
});

test("skip goes straight to the paste box, and fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/invoices/new");
  const card = page.getByTestId("intake-card");
  await expect(card).toBeVisible();
  await page.screenshot({ path: "test-results/intake-phone.png" });
  await card.getByRole("button", { name: "Skip, just paste a bill" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.locator("#paste")).toBeFocused();
});
