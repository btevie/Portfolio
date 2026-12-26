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

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overbill:business-tools", "1")); }); // the advanced tools are off by default

for (const width of [390, 1280]) {
  test(`reconcile page: snapshot, no overflow and the link from Disputes (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/reconcile");
    await expect(page.getByRole("heading", { name: "Reconcile and guard" })).toBeVisible();
    await expect(page.getByTestId("snapshot")).toHaveCount(0); // nothing recovered yet, so no empty card
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.goto("/disputes");
    await page.getByRole("button", { name: "More", exact: true }).click();
    await expect(page.getByRole("link", { name: /Check quotes and statements/ })).toBeVisible();
  });
}
