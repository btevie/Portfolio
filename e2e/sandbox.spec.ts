import { expect, test, type Page } from "@playwright/test";

const open = async (page: Page, url: string) => { await page.goto(url); await page.waitForSelector("html[data-hydrated]"); };

test("a sandbox never changes the saved data, and leaving it brings the data back", async ({ page }) => {
  test.slow();
  await open(page, "/dashboard");
  await page.getByRole("button", { name: "Remove sample data" }).first().click();
  await expect(page.getByTestId("demo-banner")).toHaveCount(0);
  const read = () => page.evaluate(() => localStorage.getItem("overbill:v1"));
  await expect.poll(read).not.toBeNull();
  const before = await read();
  await open(page, "/data");
  await page.getByRole("button", { name: "Open sample cases" }).click();
  await expect(page.getByTestId("sandbox-banner")).toBeVisible();
  await open(page, "/disputes");
  await expect(page.getByText("Sandbox overdue dispute").first()).toBeVisible();
  await open(page, "/data");
  await page.getByRole("button", { name: /Danger zone/ }).click();
  await page.getByRole("button", { name: "Delete all data" }).click();
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByRole("button", { name: "Delete everything", exact: true }).click();
  await expect(page.getByText("All data deleted.").first()).toBeVisible();
  await page.getByRole("button", { name: "Back to my data" }).first().click();
  await expect(page.getByTestId("sandbox-banner")).toHaveCount(0);
  expect(await read()).toBe(before);
});

for (const path of ["/dashboard", "/invoices", "/disputes", "/payments", "/data"]) {
  test(`${path} loads with the stress profile`, async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("overbill:profile", "stress"));
    await open(page, path);
    await expect(page.getByTestId("sandbox-banner")).toBeVisible();
    await expect(page.getByText("could not be shown")).toHaveCount(0);
  });
}
