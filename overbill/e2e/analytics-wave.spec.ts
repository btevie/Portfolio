import { expect, test } from "@playwright/test";

const open = async (page: import("@playwright/test").Page, path: string) => { await page.goto(path); await page.waitForSelector("html[data-hydrated]"); };

test("bill patterns and dispute outcomes break down, and ⌘K leaves a text box alone", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await open(page, "/invoices");
  await page.getByRole("button", { name: /Patterns across your bills/ }).click();
  const panel = page.getByTestId("bill-patterns");
  await expect(panel.getByText("One-off or irregular", { exact: false })).toBeVisible();
  await panel.getByRole("button", { name: "Price spread" }).click();
  await expect(panel.getByRole("table")).toBeVisible();
  await panel.getByRole("button", { name: "Digit check" }).click();
  await expect(panel.getByText(/First-digit check needs 100/)).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Search invoices" });
  await search.focus();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toHaveCount(0);
  await search.blur();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toHaveCount(0);
  await open(page, "/disputes");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: /How disputes turn out/ }).click();
  await page.getByTestId("dispute-outcomes").getByRole("button", { name: "By finding type" }).click();
  await expect(page.getByTestId("dispute-outcomes").getByRole("rowheader", { name: /Added by hand/ })).toBeVisible();
  expect(errors).toEqual([]);
});
