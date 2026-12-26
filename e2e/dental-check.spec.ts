import { expect, test } from "@playwright/test";

// Made-up code and price: nothing here is an official figure.
test("a dental line above a loaded maximum is named, after the person confirms", async ({ page }) => {
  await page.goto("/invoices/new"); await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.locator("#paste").fill("Tandartspraktijk De Linde\nFactuurdatum: 04-11-2026\nVervaldatum: 18-11-2026\nZ001 Periodiek mondonderzoek 1 x 26,64 = 26,64\nTotaal EUR 26,64");
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await page.getByRole("checkbox", { name: /I checked the highlighted/ }).check();
  await page.getByRole("button", { name: "Check this bill" }).click();
  await page.getByRole("link", { name: /See what we found|Open invoice|Open the bill/ }).first().click().catch(() => {});
  const card = page.getByTestId("dental-check");
  await card.getByText("Dutch price check").click();
  await expect(card.getByLabel("Code for line 1")).toHaveValue("Z001");
  await card.getByLabel("Load a dental price file").setInputFiles({ name: "p.csv", mimeType: "text/csv", buffer: Buffer.from("year;code;max\n2026;Z001;20,00\n") });
  await expect(card.getByText(/Above the maximum/)).toHaveCount(0); // nothing is claimed before the person checks
  await card.getByRole("checkbox").check();
  await expect(card.getByText("Above the maximum of €20.00 by €6.64 each.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Copy the question in Dutch" })).toBeVisible();
  await card.screenshot({ path: "test-results/dental-card.png" });
});
