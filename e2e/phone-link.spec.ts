import { expect, test } from "@playwright/test";

// 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

/** Can this machine connect two bare WebRTC peers at all? A VPN or firewall can block it, whatever the app does. */
async function directLinkWorks(page: import("@playwright/test").Page): Promise<boolean> {
  return page.evaluate(async () => {
    const a = new RTCPeerConnection({ iceServers: [] }), b = new RTCPeerConnection({ iceServers: [] });
    const gathered = (p: RTCPeerConnection) => new Promise<void>((r) => { p.onicegatheringstatechange = () => { if (p.iceGatheringState === "complete") r(); }; setTimeout(r, 4000); });
    const channel = a.createDataChannel("probe");
    const open = new Promise<boolean>((r) => { channel.onopen = () => r(true); setTimeout(() => r(false), 12_000); });
    const offered = gathered(a); await a.setLocalDescription(await a.createOffer()); await offered;
    await b.setRemoteDescription(a.localDescription!);
    const answered = gathered(b); await b.setLocalDescription(await b.createAnswer()); await answered;
    await a.setRemoteDescription(b.localDescription!);
    const ok = await open; a.close(); b.close(); return ok;
  });
}

test("phone photo reaches the laptop upload list over a direct WebRTC link", async ({ browser }) => {
  test.setTimeout(60_000);
  const probe = await browser.newPage();
  const works = await directLinkWorks(probe);
  await probe.close();
  test.skip(!works, "This machine cannot open a direct WebRTC link between two local peers (check for a VPN or firewall).");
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
  await expect(laptop.getByText("receipt.png").first()).toBeVisible({ timeout: 10_000 });
});
