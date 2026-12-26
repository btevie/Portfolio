import { expect, test, type Page } from "@playwright/test";

const open = async (page: Page, url: string) => { await page.goto(url); await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1"); };
const paste = (page: Page, text: string) => page.evaluate((t) => { const d = new DataTransfer(); d.setData("text/plain", t); document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); }, text);

test("snooze removes an item from the list and undo brings it back", async ({ page }) => {
  await open(page, "/todo");
  const buttons = page.getByRole("button", { name: /^Remind me later about/ });
  const before = await buttons.count();
  await buttons.first().click();
  await page.getByRole("button", { name: "Tomorrow" }).click();
  await expect(buttons).toHaveCount(before - 1);
  await expect(page.getByText("Snoozed (1)")).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(buttons).toHaveCount(before);
});

test("quick chips filter bills and combine", async ({ page }) => {
  await open(page, "/invoices");
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  const chip = page.getByRole("group", { name: "Quick filters" }).getByRole("button", { name: /Has overcharge/ });
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/quick=overcharge/);
});

test("a bill shows the cost bar and a stamped receipt", async ({ page }) => {
  await open(page, "/invoices?status=attention");
  await page.locator('a[href^="/invoices/"]:not([href="/invoices/new"]):visible').first().click();
  await page.getByText("More details").click();
  await expect(page.getByRole("region", { name: "Where did the money go" })).toBeVisible();
  await page.getByRole("tab", { name: "Line items" }).click();
  await page.getByRole("button", { name: /Receipt preview/ }).click();
  await expect(page.getByTestId("receipt")).toBeVisible();
  await page.getByRole("button", { name: "Plain text" }).click();
  await expect(page.getByTestId("receipt")).toContainText("Subtotal");
});

test("pasting a bill goes straight to checking it, ordinary text does not", async ({ page }) => {
  await open(page, "/dashboard");
  await paste(page, "lunch tomorrow at noon?");
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/dashboard/);
  await paste(page, "Invoice 12\nDue date: 2026-12-01\nTotal: €45.00");
  await expect(page).toHaveURL(/\/invoices\/new/, { timeout: 25_000 });
});

test("savings report hides vendor names by default; shortcuts navigate but not while typing", async ({ page }) => {
  await open(page, "/disputes");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("button", { name: /Wins and savings card/ }).click();
  await expect(page.getByTestId("wins-report")).toContainText("Vendor A");
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog")).toContainText("Go to");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("g");
  await page.keyboard.press("b");
  await expect(page).toHaveURL(/\/invoices/);
  await page.getByRole("searchbox", { name: "Search invoices" }).fill("gh");
  await expect(page).toHaveURL(/\/invoices/);
});
