import { expect, test } from "@playwright/test";

// A boxed row inside a rounded, clipping list gets its corners cut off. Open every section and look for that.
const ROUTES = ["/dashboard", "/invoices", "/invoices/new", "/vendors", "/disputes", "/settings", "/outlook", "/findings", "/payments", "/reconcile", "/subscriptions", "/books", "/data", "/medical-audit", "/help"];

for (const theme of ["light", "dark"]) {
  test(`no cut-off box borders (${theme})`, async ({ page }) => {
    test.setTimeout(240_000);
    const cut: string[] = [];
    for (const route of ROUTES) {
      await page.goto(route);
      await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1");
      await page.waitForLoadState("networkidle"); // sample data and lazy panels arrive after hydration
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      for (let i = 0; i < 3; i++) { // sections nest, so open in passes
        await page.evaluate(() => {
          document.querySelectorAll<HTMLDetailsElement>("main details:not([open])").forEach((d) => { d.open = true; });
          document.querySelectorAll<HTMLElement>('main button[aria-expanded="false"][aria-controls]:not([aria-haspopup])').forEach((b) => b.click());
        });
        await page.waitForTimeout(600);
      }
      if (route === "/invoices") await expect(page.getByRole("button", { name: /Out-of-pocket cap/ })).toHaveAttribute("aria-expanded", "true");
      const hits = await page.evaluate(() => {
        const found: string[] = [];
        for (const el of document.querySelectorAll<HTMLElement>("main :is(div, section, details, article, ul, dl)")) {
          const s = getComputedStyle(el), r = el.getBoundingClientRect();
          const boxed = (["Top", "Right", "Bottom", "Left"] as const).every((side) => parseFloat(s[`border${side}Width`]) > 0 && !/, 0\)$|\/ 0\)$|^transparent$/.test(s[`border${side}Color`]));
          if (!boxed || r.width < 60 || r.height < 24) continue;
          for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
            const as = getComputedStyle(a), q = a.getBoundingClientRect();
            if (as.overflowX === "visible" && as.overflowY === "visible") continue;
            if (/auto|scroll/.test(as.overflowX + as.overflowY) || q.height < 5) break;
            const past = r.right > q.right + 1 || r.left < q.left - 1 || r.bottom > q.bottom + 1;
            const radius = parseFloat(as.borderBottomLeftRadius);
            const corner = radius > 6 && parseFloat(s.borderBottomLeftRadius) < radius - 3 && Math.abs(r.left - q.left) < radius / 3 && (Math.abs(r.bottom - q.bottom) < radius / 3 || Math.abs(r.top - q.top) < radius / 3);
            if (past || corner) { found.push(`${el.tagName.toLowerCase()} "${el.textContent?.trim().slice(0, 40)}"`); break; }
          }
        }
        return found;
      });
      cut.push(...hits.map((h) => `${route}: ${h}`));
    }
    expect(cut).toEqual([]);
  });
}
