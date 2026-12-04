import { expect, test as base, type Page } from "@playwright/test";

const test = base.extend({
  page: async ({ page }, use) => {
    const goto = page.goto.bind(page);
    page.goto = async (url, options) => {
      const res = await goto(url, options);
      await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1");
      await page.waitForLoadState("networkidle");
      return res;
    };
    await use(page);
  },
});

const PHONES = [
  { name: "iPhone SE / mini (375×812)", viewport: { width: 375, height: 812 } },
  { name: "iPhone 15 (393×852)", viewport: { width: 393, height: 852 } },
];

/** Nothing may be wider than the screen, or the page scrolls sideways. */
async function noSidewaysScroll(page: Page) {
  const w = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  expect(w.scroll, `page is ${w.scroll}px wide on a ${w.inner}px screen`).toBeLessThanOrEqual(w.inner);
  // Tables must be stacked cards, not a strip that scrolls sideways inside its card.
  const strips = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("table")].filter((t) => t.offsetParent && !t.closest(".sr-only") && t.getBoundingClientRect().width > 2 && !t.closest("[data-allow-scroll]") && t.parentElement && t.parentElement.scrollWidth > t.parentElement.clientWidth + 1).map((t) => t.querySelector("caption")?.textContent || t.querySelector("th")?.textContent || "table"));
  expect(strips, `tables that scroll sideways: ${strips.join(", ")}`).toEqual([]);
}

/** The bottom bar must be on screen, above the home indicator, and not covered by anything. */
async function bottomNavOk(page: Page) {
  const nav = page.getByRole("navigation", { name: "Main" }).last();
  await expect(nav).toBeVisible();
  const box = (await nav.boundingBox())!;
  const vh = page.viewportSize()!.height;
  expect(box.y + box.height, "bottom bar runs off the screen").toBeLessThanOrEqual(vh);
  expect(box.y, "bottom bar is not at the bottom").toBeGreaterThan(vh / 2);
  const mid = await nav.evaluate((el) => { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height - 8); return !!hit && el.contains(hit); });
  expect(mid, "something sits on top of the bottom bar").toBe(true);
}

/** Every visible button, link and field in `scope` must be at least 44 px in both directions (WCAG 2.5.5 / Apple HIG). */
async function touchTargetsOk(page: Page, scope = "body") {
  const small = await page.evaluate((sel) => {
    const out: string[] = [];
    const root = document.querySelector(sel)!;
    for (const el of root.querySelectorAll<HTMLElement>("button, a[href], input:not([type=hidden]):not(.sr-only), select, textarea, [role=button], [role=tab], [role=radio], summary")) {
      // A tick box is tapped through its label, so the label is the real touch target.
      const hit = el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio") ? el.closest("label") ?? el : el;
      const r = hit.getBoundingClientRect(), cs = getComputedStyle(el);
      if (!r.width || !r.height || cs.visibility === "hidden" || cs.display === "none" || el.closest("[aria-hidden=true]") || el.classList.contains("sr-only")) continue;
      // Links inside running text are allowed to be as tall as the line; everything else is a control.
      if (el.tagName === "A" && cs.display === "inline") continue;
      if (r.width < 43.5 || r.height < 43.5) out.push(`${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30)}" ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    return out;
  }, scope);
  expect(small, `controls under 44×44 px:\n${small.join("\n")}`).toEqual([]);
}

for (const phone of PHONES) {
  test.describe(phone.name, () => {
    test.use({ viewport: phone.viewport, hasTouch: true, isMobile: true });

    test("dashboard: no sideways scroll, bottom bar clear, big touch targets", async ({ page }) => {
      await page.goto("/demo");
      await page.goto("/dashboard");
      await noSidewaysScroll(page);
      await bottomNavOk(page);
      await touchTargetsOk(page, "main");
      await touchTargetsOk(page, "nav[aria-label=Main]:last-of-type");
    });

    test("invoice review: no sideways scroll and big touch targets", async ({ page }) => {
      await page.goto("/demo");
      await page.goto("/invoices/inv-orbit-resend");
      await noSidewaysScroll(page);
      await bottomNavOk(page);
      await touchTargetsOk(page, "main");
    });

    test("medical bill view: no sideways scroll and big touch targets", async ({ page }) => {
      await page.goto("/demo");
      await page.goto("/invoices/inv-lumen-7");
      await page.getByRole("tab", { name: "Medical & notes" }).click();
      await page.getByRole("button", { name: "Mark it as medical" }).click();
      const checks = page.getByRole("tab", { name: "Medical & notes" });
      if ((await checks.getAttribute("aria-expanded")) !== "true") await checks.click();
      await expect(page.getByTestId("medical-tracker")).toBeVisible();
      await noSidewaysScroll(page);
      await touchTargetsOk(page, "main");
    });

    test("dispute dialog: fits the screen, text fields are 16px, actions stay visible", async ({ page }) => {
      await page.goto("/demo");
      await page.goto("/invoices/inv-orbit-resend");
      await page.getByRole("button", { name: /Dispute .* overcharge|Draft a question/ }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await noSidewaysScroll(page);
      // The sheet slides in from the bottom: wait for it to settle, then it must sit fully inside the screen.
      await expect.poll(async () => { const b = (await dialog.boundingBox())!; return b.y + b.height; }, { timeout: 5000 }).toBeLessThanOrEqual(phone.viewport.height);
      // iOS Safari zooms into any field below 16px, which breaks the layout.
      const sizes = await dialog.locator("input:not([type=checkbox]):not([type=radio]), textarea, select").evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
      for (const s of sizes) expect(s).toBeGreaterThanOrEqual(16);
      await touchTargetsOk(page, "[role=dialog]");
    });

    test("upload: Snap a bill opens the rear camera", async ({ page }) => {
      await page.goto("/invoices/new");
      const cam = page.locator('input[type=file][capture=environment]').first();
      await expect(cam).toHaveAttribute("accept", "image/*");
      await expect(page.getByText("Snap a bill")).toBeVisible();
    });
  });
}
