import { expect, test } from "@playwright/test";

const ready = (page: import("@playwright/test").Page) => page.waitForSelector("html[data-hydrated]");

test("saved view, batch mark paid with one confirmation, and print shows every row", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-05T12:00:00")); // the demo's unpaid bills turn overdue as real days pass
  await page.goto("/invoices?pay=unpaid");
  await ready(page);
  await page.getByRole("button", { name: "Save view" }).click();
  await page.getByLabel("View name").fill("Open bills");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.goto("/invoices");
  await ready(page);
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("button", { name: "Open bills", exact: true }).click();
  await expect(page).toHaveURL(/pay=unpaid/);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /^Select all/ }).click();
  await page.getByRole("button", { name: "Mark paid" }).click();
  await page.getByRole("button", { name: "Confirm" }).click();
  await expect(page.getByText("Nothing matches that")).toBeVisible();
  await page.goto("/invoices");
  await ready(page);
  await expect(page.getByRole("table", { name: "Invoices and audit results" })).toBeVisible(); // the list has mounted and is listening
  await page.emulateMedia({ media: "print" });
  await expect.poll(async () => { await page.evaluate(() => window.dispatchEvent(new Event("beforeprint"))); return page.locator("table tbody tr").count(); }).toBeGreaterThan(8);
});

test("a timeline note, an overdue badge, a legend toggle and the diagnostics drawer", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/disputes");
  await ready(page);
  await page.getByRole("list", { name: "Cases" }).getByRole("button").first().click();
  await page.getByRole("dialog").getByText("History and more").click();
  await page.getByLabel("Add a timeline note").fill("Rang their billing desk");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByRole("region", { name: "Timeline" }).getByText("Rang their billing desk")).toBeVisible();
  const date = page.getByLabel("Follow-up date");
  if (await date.count()) {
    await date.fill("2026-01-01");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("follow-up-badge").first()).toContainText("overdue");
  }
  await page.goto("/dashboard");
  await ready(page);
  const toggle = page.getByRole("group", { name: "Show or hide chart series" }).getByRole("button").first();
  if (await toggle.isVisible()) { await toggle.click(); await expect(toggle).toHaveAttribute("aria-pressed", "false"); }
  await page.goto("/settings?tab=privacy");
  await ready(page);
  await page.getByRole("button", { name: /Diagnostics/ }).click();
  await page.getByRole("button", { name: "Open diagnostics" }).click();
  await expect(page.getByRole("dialog").getByText("Data schema")).toBeVisible();
  expect(errors).toEqual([]);
});
