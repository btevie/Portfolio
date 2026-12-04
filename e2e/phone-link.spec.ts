import { expect, test } from "@playwright/test";

// 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("phone photo reaches the laptop upload list over a direct WebRTC link", async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  // The app's own security policy forbids reading the clipboard, so remember what it copies instead.
  await ctx.addInitScript(() => { const write = navigator.clipboard.writeText.bind(navigator.clipboard); navigator.clipboard.writeText = (t: string) => { (window as unknown as { copied: string }).copied = t; return write(t); }; });
  const copied = (p: import("@playwright/test").Page) => p.evaluate(() => (window as unknown as { copied: string }).copied);
  const laptop = await ctx.newPage();
  await laptop.goto("/invoices/new");
  await laptop.getByRole("button", { name: /scan with phone/i }).click();
  await laptop.getByRole("button", { name: /copy link instead/i }).click();
  const link = await copied(laptop);
  expect(link).toContain("/phone#o=");

  const phone = await ctx.newPage();
  await phone.goto(link);
  await phone.getByRole("button", { name: /copy code/i }).click();
  const answer = await copied(phone);
  await laptop.getByLabel("Code from your phone").fill(answer);
  await laptop.getByRole("button", { name: /^connect$/i }).click();
  await expect(laptop.getByText(/^Connected\./)).toBeVisible({ timeout: 20_000 });

  await expect(phone.getByText(/Connected\. Photos go straight/)).toBeVisible();
  await phone.getByLabel("Take a photo of a receipt or bill").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: PNG });
  await expect(phone.getByText("1 sent")).toBeVisible();
  await laptop.keyboard.press("Escape");
  await expect(laptop.getByText("receipt.png")).toBeVisible({ timeout: 10_000 });
});
