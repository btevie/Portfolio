import { expect, test } from "@playwright/test";

// Only means something with the paywall on: NEXT_PUBLIC_PAYWALL=1 npx playwright test e2e/pro-locks.spec.ts
test.skip(process.env.NEXT_PUBLIC_PAYWALL !== "1", "the paywall is off");

test("a free visitor sees the Premium card instead of the paid tools, and keeps the warnings", async ({ page }) => {
  await page.goto("/demo");
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/forensics");
  await expect(page.getByText("Forensic analysis is part of Premium")).toBeVisible();
  await expect(page.getByRole("button", { name: /Payment signals/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Contract limits/ })).toHaveCount(0);
  for (const path of ["/payments", "/close", "/books"]) {
    await page.goto(path);
    await expect(page.getByText("This business tool is part of Premium")).toBeVisible();
  }
  await page.goto("/outlook");
  await expect(page.getByText("The spending outlook is part of Premium")).toBeVisible();
  await page.goto("/reconcile");
  // The warnings tab stays free; the quotes tab is the paid one.
  await expect(page.getByRole("button", { name: /^Findings/ })).toBeVisible();
  await expect(page.getByText("This business tool is part of Premium")).toHaveCount(0);
  await page.getByRole("button", { name: /^Quotes/ }).click();
  await expect(page.getByText("This business tool is part of Premium")).toBeVisible();
});
