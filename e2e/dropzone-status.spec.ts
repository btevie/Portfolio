import { expect, test } from "@playwright/test";

test("the drop zone itself confirms what was added", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "a.csv", mimeType: "text/csv", buffer: Buffer.from("description,quantity,unit_price\nHosting,1,10.00\n") });
  await expect(page.getByTestId("dropzone-status")).toHaveText(/1 file added/);
  await expect(page.getByText("Add more")).toBeVisible();
});
