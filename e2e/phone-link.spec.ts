import { expect, test } from "@playwright/test";

// 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("phone photo reaches the laptop upload list over a direct WebRTC link", async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const laptop = await ctx.newPage();
  await laptop.goto("/invoices/new");
  await laptop.getByRole("button", { name: /scan with phone/i }).click();
  await laptop.getByRole("button", { name: /copy link instead/i }).click();
  const link = await laptop.evaluate(() => navigator.clipboard.readText());
  expect(link).toContain("/phone#o=");
  { const z = await import("node:zlib"); const sdp = JSON.parse(z.gunzipSync(Buffer.from(link.split("#o=")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64")).toString()).s as string; console.log("CANDS", sdp.split("\n").filter((l) => l.startsWith("a=candidate")).join(" || ")); }

  laptop.on("console", (m) => { if (m.text().startsWith("DBG")) console.log(m.text()); });
  const phone = await ctx.newPage();
  phone.on("console", (m) => { if (m.text().startsWith("DBG")) console.log(m.text()); });
  await phone.goto(link);
  await phone.getByRole("button", { name: /copy code/i }).click();
  const answer = await phone.evaluate(() => navigator.clipboard.readText());
  await laptop.getByLabel("Code from your phone").fill(answer);
  await laptop.getByRole("button", { name: /^connect$/i }).click();
  await laptop.waitForTimeout(6000); console.log("LAPTOP", (await laptop.getByRole("dialog").innerText()).slice(0, 600).replace(/\n+/g, " | "));
  await expect(laptop.getByText(/^Connected\./)).toBeVisible({ timeout: 20_000 });

  await expect(phone.getByText(/Connected\. Photos go straight/)).toBeVisible();
  await phone.getByLabel("Take a photo of a receipt or bill").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: PNG });
  await expect(phone.getByText("1 sent")).toBeVisible();
  await laptop.keyboard.press("Escape");
  await expect(laptop.getByText("receipt.png")).toBeVisible({ timeout: 10_000 });
});
