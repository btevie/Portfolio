import { expect, test as base } from "@playwright/test";

const test = base.extend({
  page: async ({ page }, use) => {
    const goto = page.goto.bind(page);
    page.goto = async (url, options) => {
      const res = await goto(url, options);
      await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1");
      await page.waitForLoadState("networkidle");
      return res;
    };
    await use(page);
  },
});

for (const width of [390, 1280]) {
  test(`safe to spend, budget alert, lower a bill and sweep (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/money");
    await page.goto("/money?tab=accounts");
    await page.getByLabel("Name", { exact: true }).fill("Main");
    await page.getByLabel(/^Balance/).fill("1000000");
    await page.getByRole("button", { name: "Add account" }).click();
    await expect(page.getByTestId("account")).toHaveCount(1);
    await page.goto("/money?tab=today");
    await expect(page.getByTestId("safe-amount")).toContainText("€");
    await expect(page.getByTestId("safe-daily")).toContainText("a day");

    await page.goto("/money?tab=budgets");
    await page.getByLabel("Category", { exact: true }).first().selectOption("Dining");
    await page.getByLabel(/^Monthly limit/).fill("50");
    await page.getByRole("button", { name: "Set budget" }).click();
    await page.getByLabel("Where").fill("Luigi Pizzeria");
    await page.getByLabel(/^Amount/).fill("60");
    await page.getByRole("button", { name: "Add spending" }).click();
    await expect(page.getByTestId("budget-alerts")).toContainText("Dining is over budget");

    await page.goto("/money?tab=lower");
    await page.getByLabel("Provider").fill("Comcast");
    await page.getByLabel(/^What you pay now/).fill("80");
    await page.getByRole("button", { name: "Next" }).click();
    await page.getByLabel("Their price per month").fill("55");
    await expect(page.getByTestId("leverage")).toContainText("cheaper");
    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByText(/loyalty/).first()).toBeVisible();
    await page.getByRole("button", { name: "I made the call" }).click();
    await page.getByLabel("New price per month").fill("60");
    await page.getByRole("button", { name: "Save the win" }).click();

    await page.goto("/money?tab=goals");
    await page.getByLabel("Jar name").fill("Holiday");
    await page.getByLabel(/^Target/).fill("500");
    await page.getByRole("button", { name: "Add jar" }).click();
    await page.getByTestId("sweep").first().click();
    await expect(page.getByTestId("goal")).toContainText("20.00");
    await expect(page.getByTestId("sweep")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}
