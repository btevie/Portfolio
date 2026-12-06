import { expect, test } from "@playwright/test";

test("safe-to-spend warns below the buffer", async ({ page }) => {
  await page.goto("/pay-run");
  const box = page.getByTestId("safe-to-spend");
  await box.getByLabel("Bank balance now").fill("10.00");
  await box.getByLabel("Buffer to keep").fill("500.00");
  await box.getByRole("button", { name: "Save" }).click();
  await expect(box).toContainText("Lowest balance until");
  await page.screenshot({ path: "test-results/guard-payrun.png", fullPage: true });
});

test("the review walks four steps", async ({ page }) => {
  await page.goto("/hygiene");
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("Review finished")).toBeVisible();
});

test("a pasted email is read, shows its link, and a second copy is skipped", async ({ page }) => {
  await page.goto("/invoices/new?tab=text");
  const eml = ["From: billing@acme.test", "Subject: Invoice", "MIME-Version: 1.0", "Content-Type: text/html", "",
    "<p>Vendor: Acme Hosting<br>Invoice number: AC-100<br>Invoice date: 2026-11-01<br>Due date: 2026-12-01<br>Currency: EUR<br>Server 10.00<br>Total: 10.00</p>",
    '<a href="https://acme.test/cancel">Cancel subscription</a>'].join("\n");
  for (let n = 0; n < 2; n++) {
    await page.getByRole("tab", { name: "Paste text" }).click();
    await page.getByLabel(/Paste invoice text/).fill(eml);
    await page.getByRole("button", { name: "Check pasted invoice" }).click();
    await page.getByRole("tab", { name: "Paste text" }).click();
    const row = page.locator("li[data-state]").nth(n);
    await expect(row).toHaveAttribute("data-state", /done|review|duplicate/, { timeout: 60_000 });
    if ((await row.getAttribute("data-state")) === "review") {
      await page.getByRole("tab", { name: "Upload files" }).click().catch(() => {});
      const tick = row.getByLabel(/I checked the highlighted fields/);
      if (await tick.count()) await tick.check();
      await row.getByRole("button", { name: "Confirm and run audit" }).click();
    }
    await expect(row).toHaveAttribute("data-state", n ? "duplicate" : "done", { timeout: 60_000 });
    await expect(row.getByRole("link", { name: "acme.test" })).toBeVisible();
  }
});

test("the vault is created, saved to, and fills in after unlocking", async ({ page }) => {
  await page.goto("/vendors");
  await page.getByLabel("Search vendors").fill("northwind");
  await page.getByRole("link", { name: "Northwind Hosting" }).click();
  const card = page.getByTestId("vendor-ref");
  await card.locator("summary").click();
  await card.getByLabel("Vault passphrase").fill("orchid tractor velvet 91");
  await card.getByLabel("Repeat passphrase").fill("orchid tractor velvet 91");
  await card.getByRole("button", { name: "Create vault" }).click();
  await card.getByLabel("Account or customer number").fill("ACC-778899");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card).toContainText("Saved, encrypted.");
  expect(await page.evaluate(() => localStorage.getItem("overbill:ref-vault"))).not.toContain("ACC-778899");
  await page.reload();
  await card.locator("summary").click();
  await card.getByLabel("Vault passphrase").fill("orchid tractor velvet 91");
  await card.getByRole("button", { name: "Unlock vault" }).click();
  await expect(card.getByLabel("Account or customer number")).toHaveValue("ACC-778899");
});
