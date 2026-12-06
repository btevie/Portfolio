import { expect, test as base } from "@playwright/test";
import { createSeedState } from "../src/lib/data/seed";

const test = base.extend({
  page: async ({ page }, use) => {
    const goto = page.goto.bind(page);
    page.goto = async (url, options) => { const res = await goto(url, options); await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1"); return res; };
    await use(page);
  },
});

test("a statement offers to mark an open bill paid, and Forensic mode explains its figures", async ({ page }) => {
  await page.goto("/demo");
  await page.waitForURL(/dashboard/);
  type Bill = { id: string; paymentStatus: string };
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("overbill:v1") ?? '{"invoices":[]}').invoices as Bill[]);
  const bill = createSeedState().invoices.find((i) => i.paymentStatus !== "paid" && !i.isCredit && !i.paidAmount)!;
  await page.goto(`/invoices/${bill.id}`);
  await page.evaluate(() => localStorage.setItem("overbill.quant-mode", "1"));
  await page.reload();
  await expect(page.getByTestId("takeaway").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Forensic telemetry" })).toBeVisible();
  await page.getByRole("button", { name: /Frontier telemetry/ }).click();
  await expect(page.getByTestId("frontier-panel").getByTestId("takeaway")).toHaveCount(6);
  await page.getByRole("button", { name: /Level-2 frontier/ }).click();
  await expect(page.getByTestId("frontier2-panel").getByTestId("takeaway")).toHaveCount(7);
  await page.screenshot({ path: "test-results/forensic.png", fullPage: true });
  await page.goto("/payments");
  await page.getByText("Or paste rows").click();
  await page.getByLabel("Statement rows").fill(`Date,Description,Debit,Credit\n2026-11-03,${bill.vendorName} ${bill.number},${bill.total},`);
  await page.getByRole("button", { name: "Check pasted rows" }).click();
  const matches = page.getByTestId("statement-matches");
  await page.screenshot({ path: "test-results/matches.png", fullPage: true });
  await matches.getByRole("button", { name: "Mark paid" }).click();
  await expect(matches.getByRole("status")).toContainText("Recorded");
  await expect.poll(async () => (await saved()).find((i) => i.id === bill.id)?.paymentStatus).toBe("paid");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/pay-run");
  await page.getByRole("button", { name: /Priority order/ }).click();
  await page.screenshot({ path: "test-results/priority.png", fullPage: true });
});
