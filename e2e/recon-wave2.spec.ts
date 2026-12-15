import { expect, test as base } from "@playwright/test";

const test = base.extend({
  page: async ({ page }, use) => {
    const goto = page.goto.bind(page);
    page.goto = async (url, options) => { const res = await goto(url, options); await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1"); await page.waitForLoadState("networkidle"); return res; };
    await use(page);
  },
});

for (const width of [390, 1280]) {
  test(`recon sample: detections, group confirm, dated rates, removal (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/reconcile");
    await page.getByRole("button", { name: /Load example checks|Try with sample data/ }).click();
    const kinds = page.locator('[data-testid="recon-finding"]');
    await expect(kinds.filter({ hasText: "Lines vs header" }).first()).toBeVisible();
    await expect(kinds.filter({ hasText: "Dated rate" })).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.getByRole("tab", { name: /Statements/ }).or(page.getByRole("button", { name: /^Statements/ })).first().click();
    const props = page.getByTestId("group-proposal");
    await expect(props).toHaveCount(3);
    await props.filter({ has: page.locator('[data-basis="reference"]') }).or(page.locator('[data-basis="reference"]')).first().getByRole("button", { name: "Confirm this group" }).click();
    await expect(props).toHaveCount(2);
    await expect(page.getByTestId("group-links").locator("li")).toHaveCount(1);
    await page.getByRole("tab", { name: /Rates by date/ }).or(page.getByRole("button", { name: /^Rates by date/ })).first().click();
    await expect(page.getByTestId("rate-rules").locator("li")).toHaveCount(2);
    await page.getByRole("button", { name: /Remove the sample|Remove the example/ }).click();
    await expect(page.getByRole("button", { name: /Load example checks|Try with sample data/ })).toBeVisible();
    await expect(page.getByTestId("rate-rules")).toContainText("No dated rates yet");
  });
}
