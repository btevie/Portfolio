import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

const open = async (page: Page, url: string) => {
  await page.goto(url);
  await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1");
  await page.waitForLoadState("networkidle");
};

/** A one-page PDF with a real text layer, so the line can be located on it. */
function pdfOf(lines: string[]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, "\\$&");
  const content = lines.map((l, i) => `BT /F1 11 Tf 50 ${780 - i * 26} Td (${esc(l)}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const at = objects.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

test.describe("flagged lines", () => {
  test("show Expected → Billed on the line itself", async ({ page }) => {
    await open(page, "/invoices/inv-stackly-4");
    await page.getByRole("tab", { name: "Line items" }).click();
    const badge = page.getByTestId("line-delta").filter({ visible: true });
    await expect(badge).toHaveCount(1);
    await expect(badge).toContainText("Expected €114.00");
    await expect(badge).toContainText("Billed €124.00");
  });

  test("are outlined on the original bill, and pointing at the row selects the region", async ({ page }) => {
    await open(page, "/invoices/inv-stackly-4");
    await page.getByRole("tab", { name: "Line items" }).click();
    await page.getByLabel("Attach the original bill").setInputFiles({ name: "stackly.pdf", mimeType: "application/pdf", buffer: pdfOf(["Stackly Software", "Invoice STK-5403", "Team plan - seats   12   9.50   124.00", "Total 150.04"]) });
    const region = page.getByTestId("bill-document").locator("[data-line-box]");
    await expect(region).toHaveCount(1, { timeout: 20_000 });
    await expect(region).toHaveAttribute("data-active", "false");
    await page.getByRole("row", { name: /Team plan/ }).filter({ visible: true }).first().hover();
    await expect(region).toHaveAttribute("data-active", "true");
  });
});

test.describe("recoverable and saved", () => {
  for (const [name, viewport] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]] as const) {
    test(`Home shows the dispute and saved figures on ${name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await open(page, "/dashboard");
      const strip = page.getByTestId("money-strip");
      await expect(strip).toBeVisible();
      await expect(strip.getByTestId("money-strip-flagged")).toHaveCount(0); // flagged money is the big figure above, not repeated here
      await expect(strip.getByTestId("money-strip-saved")).toContainText("€192.40");
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }

  test("a finding goes Flagged → Disputed → Credited, and Home follows", async ({ page }) => {
    await open(page, "/invoices/inv-stackly-4");
    const pills = page.getByTestId("lifecycle");
    await expect(pills.locator('[aria-current="step"]')).toHaveText("Flagged");
    await pills.getByRole("button", { name: "Mark as disputed" }).click();
    await expect(pills.locator('[aria-current="step"]')).toHaveText("Disputed");
    await pills.getByRole("button", { name: "Record credit or refund" }).click();
    await expect(pills.getByText("How did €12.10 come back?")).toBeVisible();
    await pills.getByRole("button", { name: "Refunded to me" }).click();
    await page.waitForTimeout(800);
    await open(page, "/dashboard");
    await expect(page.getByTestId("money-strip-saved")).toContainText("€204.50");
  });
});

test.describe("command palette", () => {
  const palette = async (page: Page) => {
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    await expect(async () => { if (!(await dialog.isVisible())) await page.keyboard.press("Control+k"); await expect(dialog).toBeVisible({ timeout: 500 }); }).toPass();
    return dialog;
  };

  test("applies a filter", async ({ page }) => {
    await open(page, "/dashboard");
    const d = await palette(page);
    await d.getByLabel("Type a command").fill("overdue bills");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/invoices\?pay=overdue/);
  });

  test("runs an export", async ({ page }) => {
    await open(page, "/dashboard");
    const d = await palette(page);
    await d.getByLabel("Type a command").fill("export bills");
    const [file] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
    expect(file.suggestedFilename()).toMatch(/^overbill-bills-.*\.csv$/);
    expect(await readFile((await file.path())!, "utf8")).toContain("Stackly Software");
  });

  test("offers the lock, and leads to setting one up when there is none", async ({ page }) => {
    await open(page, "/dashboard");
    const d = await palette(page);
    await d.getByLabel("Type a command").fill("lock the vault");
    await expect(d.getByText("Set a password first")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/settings\?tab=privacy/);
  });

  test("still jumps to a vendor", async ({ page }) => {
    await open(page, "/dashboard");
    const d = await palette(page);
    await d.getByLabel("Type a command").fill("go to brightline");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/vendors\/v-brightline/);
  });
});

test.describe("proof card", () => {
  const openCard = async (page: Page) => {
    await open(page, "/invoices/inv-stackly-4");
    await page.getByRole("button", { name: "Show the evidence" }).click();
    await page.getByRole("button", { name: "Proof card" }).click();
    return page.getByTestId("proof-canvas");
  };

  test("previews masked, shows the invoice number only on request, and downloads a PNG", async ({ page }) => {
    const card = await openCard(page);
    await expect(card).toHaveAttribute("aria-label", /Expected €114\.00, billed €124\.00/);
    await expect(card).not.toHaveAttribute("aria-label", /STK-5403/);
    await page.getByLabel("Show the invoice number").check();
    await expect(card).toHaveAttribute("aria-label", /Invoice STK-5403/);
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download PNG" }).click()]);
    const bytes = await readFile((await file.path())!);
    expect(bytes.subarray(1, 4).toString()).toBe("PNG");
  });

  test("copies the image", async ({ page }) => {
    // Stubbed: the app's Permissions-Policy blocks reading the real clipboard.
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { write: async (items: ClipboardItem[]) => { (window as unknown as { copied: string[] }).copied = items.flatMap((i) => [...i.types]); } } }));
    await openCard(page);
    await page.getByRole("button", { name: "Copy image" }).click();
    await expect(page.getByText("Copied. Paste it into your email or ticket.")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { copied: string[] }).copied)).toContain("image/png");
  });
});

test.describe("money hierarchy", () => {
  test("a likely error is red and a review item is amber in the bill list", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, "/invoices");
    const risk = (number: string) => page.getByRole("row", { name: new RegExp(number) }).getByTestId("row-risk");
    await expect(risk("STK-5403")).toHaveClass(/text-bad/);
    await expect(risk("BT-88104")).toHaveClass(/text-warn/);
  });
});

test.describe("review and trust", () => {
  test("flagged review steps and decides from the keyboard", async ({ page }) => {
    await open(page, "/findings");
    await page.getByRole("button", { name: "Review flagged one by one" }).click();
    const review = page.getByTestId("flagged-review");
    await expect(review).toContainText(/^1 of \d+/);
    await page.keyboard.press("j");
    await expect(review).toContainText(/^2 of \d+/);
    await page.keyboard.press("k");
    await expect(review).toContainText(/^1 of \d+/);
    await page.keyboard.press("c");
    await expect(review).toContainText(/^2 of \d+/);
    await page.keyboard.press("ArrowLeft");
    await expect(review).toContainText(/^1 of \d+ · Approved/);
    await page.keyboard.press("Escape");
    await expect(review).toBeHidden();
  });

  test("the calculation can be inspected and copied", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => { (window as unknown as { copied: string }).copied = t; } } }));
    await open(page, "/invoices/inv-stackly-4");
    await page.getByRole("button", { name: "Show the evidence" }).click();
    const proof = page.getByTestId("proof-breakdown").filter({ visible: true }).first();
    await expect(proof.getByTestId("variance-line")).toContainText(/Expected .* vs\. Billed .* = Variance/);
    await proof.getByRole("button", { name: "Copy proof" }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { copied?: string }).copied ?? "")).toContain("Variance");
  });

  test("a vendor card shows its spend drift", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, "/vendors");
    await expect(page.getByTestId("vendor-drift").first()).toContainText(/[+−]\d+\.\d% over \d+ bills/);
  });
});
