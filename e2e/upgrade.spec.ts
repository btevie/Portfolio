import { expect, test, type Page } from "@playwright/test";

const open = async (page: Page, url: string) => { await page.goto(url); await page.waitForSelector("html[data-hydrated]"); };

test("? lists shortcuts, stays quiet while typing, and Esc closes it", async ({ page }) => {
  await open(page, "/invoices");
  await page.locator("#top-search").fill("");
  await page.locator("#top-search").press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
  await page.locator("#top-search").blur();
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toHaveCount(0);
});

test("sample removal is snapshotted, undone and redone from the keyboard", async ({ page }) => {
  await open(page, "/dashboard");
  await page.getByTestId("demo-banner").getByRole("button", { name: "Options" }).click();
  await page.getByTestId("demo-banner").getByRole("button", { name: "Remove sample data" }).click();
  await expect(page.getByTestId("demo-banner")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByTestId("demo-banner")).toBeVisible();
  await expect(page.getByText("Undone: Sample data removed")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(page.getByTestId("demo-banner")).toHaveCount(0);
  await open(page, "/settings?tab=privacy");
  await expect(page.getByRole("button", { name: "Restore snapshot" })).toHaveCount(1);
});

test("privacy mode blurs personal details and survives a reload; density and pins persist", async ({ page }) => {
  await open(page, "/vendors");
  await page.getByRole("list", { name: "Vendors" }).getByRole("link").first().click();
  await page.getByRole("button", { name: /^Pin / }).click();
  await page.getByRole("button", { name: "Privacy mode" }).first().click();
  await page.getByRole("button", { name: "Your profile menu" }).click();
  await page.getByRole("menuitem", { name: /^Row spacing/ }).click();
  await open(page, "/invoices");
  await expect(page.getByRole("navigation", { name: "Pinned and recent" }).getByRole("link")).toHaveCount(1);
  await expect(page.locator("html")).toHaveAttribute("data-redact", "1");
  await expect(page.locator("html")).toHaveAttribute("data-density", "spacious");
  await expect(page.locator("main [data-pii]").first()).toBeAttached();
});

for (const theme of ["light", "dark"]) for (const [name, width, height] of [["phone", 390, 844], ["laptop", 1440, 900]] as const) {
  test(`screens ${theme} ${name}`, async ({ page }) => {
    test.skip(!process.env.SHOTS, "screenshots on request");
    await page.setViewportSize({ width, height });
    await page.addInitScript((t) => localStorage.setItem("overbill:theme", t), theme);
    await open(page, "/vendors");
    await page.locator("main a[href^='/vendors/']").filter({ visible: true }).first().click();
    await page.getByRole("button", { name: /^Pin / }).click();
    await open(page, "/dashboard");
    await page.getByRole("button", { name: "Privacy mode" }).filter({ visible: true }).click();
    await page.screenshot({ path: `${process.env.SHOTS}/home-${theme}-${name}.png` });
    await open(page, "/settings?tab=privacy");
    await page.screenshot({ path: `${process.env.SHOTS}/settings-${theme}-${name}.png`, fullPage: true });
  });
}
