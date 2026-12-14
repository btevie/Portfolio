import { expect, test } from "@playwright/test";

test("the To do page lists every kind of follow-up in one place", async ({ page }) => {
  await page.goto("/todo");
  await expect(page.getByRole("heading", { name: "To do", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Bills to pay" }).first()).toBeVisible();
  await expect(page.getByRole("region", { name: /Overdue|Due soon|Later/ }).first()).toBeVisible();
});

test("the Data page shows how full browser storage is", async ({ page }) => {
  await page.goto("/settings?tab=privacy");
  await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1"); // a click before hydration does nothing
  await page.getByRole("button", { name: /Restore from a backup or export a CSV/ }).click();
  await expect(page.getByTestId("storage-use")).toContainText("of about 5 MB");
});
