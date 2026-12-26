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
  test(`price watch saves a promo and projects the next bill (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/subscriptions");
    await expect(page.getByRole("heading", { name: "Subscriptions", exact: true, level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "Price watch", exact: true }).click();
    await page.getByRole("button", { name: /Add a promo or introductory rate/ }).click();
    await page.getByLabel("Vendor").selectOption({ label: "Northwind Hosting" });
    await page.getByLabel("Word on the bill line").fill("hosting");
    await page.getByLabel("Promo ends").fill("2026-12-20");
    await page.getByLabel("Promo unit price").fill("138");
    await page.getByLabel("Price afterwards").fill("200");
    // The panel is still sliding open on a busy machine, and a click during the slide is lost: press again until it takes.
    await expect(async () => {
      await page.getByRole("button", { name: "Save promo" }).click();
      await expect(page.getByText(/Next bill around/)).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 15_000 });
    await page.reload();
    await page.getByRole("button", { name: "Price watch", exact: true }).click(); // the tab is not kept across a reload
    await expect(page.getByText(/Next bill around/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });

  test(`bill page offers simulator, proof and scripts (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/invoices/inv-northwind-7");
    await page.getByTestId("more-details").locator("> summary").click();
    await page.getByRole("button", { name: /Compare rates and usage/ }).click();
    await page.getByLabel("Compare against").selectOption("previous");
    await expect(page.getByText(/more than the scenario/)).toBeVisible();
    await page.getByRole("button", { name: /Forensic X-ray/ }).click();
    await expect(page.getByTestId("share-summary")).toContainText("sums reproduce");
    await expect(page.getByTestId("share-summary")).not.toContainText("Northwind");
    await page.getByRole("button", { name: /Letters, scripts and cancellation/ }).click();
    await page.getByRole("button", { name: "Polite retention" }).click();
    await expect(page.getByRole("textbox", { name: "Letter" })).toHaveValue(/would like to stay/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}

test("a dispute case shows its clocks and evidence", async ({ page }) => {
  await page.goto("/disputes");
  const id = await page.evaluate(() => (JSON.parse(localStorage.getItem("overbill:v1") ?? "null")?.recovery ?? [])[0]?.id as string | undefined);
  await page.goto(`/disputes?case=${encodeURIComponent(id ?? "rec-1")}`);
  await page.getByRole("dialog").getByText("History and more").click();
  await expect(page.getByRole("region", { name: "Clocks, holds and evidence" })).toBeVisible();
});
