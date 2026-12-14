import { expect, test } from "@playwright/test";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("an added screenshot can be viewed and downloaded from the upload list", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByAltText("Preview of receipt.png")).toBeVisible();
  await page.getByRole("button", { name: "View receipt.png" }).click();
  await expect(page.getByRole("dialog").getByAltText("receipt.png")).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: /Download/ }).click()]);
  expect(download.suggestedFilename()).toBe("receipt.png");
});

test("a CSV can be downloaded again too", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "bill.csv", mimeType: "text/csv", buffer: Buffer.from("description,quantity,unit_price\nHosting,1,10.00\n") });
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /^Download$/ }).first().click()]);
  expect(download.suggestedFilename()).toBe("bill.csv");
});
