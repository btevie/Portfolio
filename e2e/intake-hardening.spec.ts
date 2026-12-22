import { expect, test, type Page } from "@playwright/test";

const csv = (item: string, price: string, number = item.slice(0, 3).toUpperCase() + "-1") => ({ name: `${item}.csv`, mimeType: "text/csv", buffer: Buffer.from(`vendor,invoice_number,date,description,quantity,unit_price\n${item} Supplies,${number},2026-11-25,Paper,1,${price}\n`) });
/** A bill read from a CSV always asks for a quick confirmation of the highlighted fields: tick it and save. */
async function confirm(page: Page) {
  const save = page.getByRole("button", { name: "Check this bill" });
  await expect(save.first()).toBeVisible({ timeout: 20_000 });
  while (await save.count()) {
    const box = page.getByRole("checkbox", { name: /I checked the highlighted fields/ }).first();
    if (await box.count()) await box.check();
    await save.first().click();
    await page.waitForTimeout(400);
  }
}
test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overbill:first-open", "1")); }); // the first-bill auto-open is tested on its own below
const locked = { name: "locked.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n1 0 obj\n<< >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 9 0 R >>\n%%EOF") };

test("a locked PDF, an empty file and a good CSV in one drop: the good one is read, the others say what to do", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByLabel("Choose invoice files").setInputFiles([csv("Hosting", "10.00"), locked, { name: "empty.csv", mimeType: "text/csv", buffer: Buffer.alloc(0) }]);
  const problems = page.getByTestId("intake-problem");
  await expect(problems).toHaveCount(2);
  await expect(page.locator('[data-code="locked"]')).toContainText(/password/i);
  await expect(page.locator('[data-code="locked"]').getByRole("button", { name: "Paste the text instead" })).toBeVisible();
  await expect(page.locator('[data-code="empty"]').getByRole("button", { name: "Remove" })).toBeVisible();
  await page.getByRole("button", { name: /Read and check 1 invoice/ }).click();
  await confirm(page);
  await expect(page.getByRole("link", { name: /See what we found|Open invoice/ }).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("handoff")).toContainText(/1 bill checked/);
});

test("files added after the first batch carry on by themselves, and Remove clears a problem row", async ({ page }) => {
  await page.goto("/invoices/new");
  const input = page.getByLabel("Choose invoice files");
  await input.setInputFiles(csv("Alpha", "5.00"));
  // a single file is checked as soon as it is picked
  await confirm(page);
  await expect(page.getByTestId("handoff")).toBeVisible({ timeout: 20_000 });
  await input.setInputFiles([csv("Beta", "6.00"), locked]);
  await confirm(page); // no "Read and check" press this time: the new file was picked up on its own
  await expect(page.getByTestId("handoff")).toContainText(/2 bills checked/, { timeout: 20_000 });
  await page.locator('[data-code="locked"]').getByRole("button", { name: "Remove" }).click();
  await expect(page.getByTestId("intake-problem")).toHaveCount(0);
});

test("a repeat offers Skip, Keep separate and, for a corrected total, Link as revision", async ({ page }) => {
  await page.goto("/invoices/new");
  const input = page.getByLabel("Choose invoice files");
  const bill = (total: string) => ({ name: "inv.csv", mimeType: "text/csv", buffer: Buffer.from(`vendor,invoice_number,date,description,quantity,unit_price\nZed Hosting,Z-1,2026-11-01,Plan,1,${total}\n`) });
  await input.setInputFiles(bill("100.00"));
  // a single file is checked as soon as it is picked
  await confirm(page);
  await expect(page.getByTestId("handoff")).toBeVisible({ timeout: 20_000 });
  await input.setInputFiles({ ...bill("120.00"), name: "inv-v2.csv" });
  await confirm(page);
  const prompt = page.getByTestId("dupe-prompt");
  await expect(prompt).toBeVisible({ timeout: 20_000 });
  for (const name of ["Skip", "Keep separate", "Link as revision"]) await expect(prompt.getByRole("button", { name })).toBeVisible();
  await prompt.getByRole("button", { name: "Link as revision" }).click();
  await expect(page.getByText(/Linked as a revision/)).toBeVisible();
});

test("the first bill someone checks opens by itself, once", async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem("overbill:first-open"));
  await page.goto("/invoices/new");
  await page.getByLabel("Choose invoice files").setInputFiles([csv("Hosting", "10.00")]);
  const save = page.getByRole("button", { name: "Check this bill" });
  await expect(save.first()).toBeVisible({ timeout: 20_000 });
  const box = page.getByRole("checkbox", { name: /I checked the highlighted fields/ }).first();
  if (await box.count()) await box.check();
  await save.first().click();
  await expect(page).toHaveURL(/\/invoices\/(?!new(?:[?#]|$))[^/]+$/, { timeout: 20_000 });
});
