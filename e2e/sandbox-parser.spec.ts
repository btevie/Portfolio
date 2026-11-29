import { expect, test } from "@playwright/test";

test("the sandboxed email parser runs its worker inside the opaque-origin frame", async ({ page }) => {
  await page.goto("/privacy");
  const out = await page.evaluate(async () => {
    const bytes = new TextEncoder().encode("From: a@b.c\r\nSubject: Factuur 1\r\nContent-Type: text/plain\r\n\r\nTotaal 12.50\r\n").buffer;
    return await new Promise<unknown>((resolve) => {
      const f = document.createElement("iframe");
      f.setAttribute("sandbox", "allow-scripts"); f.src = "/sandbox/parser.html";
      const t = setTimeout(() => resolve("timeout"), 8000);
      window.addEventListener("message", (e) => {
        if (e.source !== f.contentWindow) return;
        const m = e.data;
        if (m.ready) f.contentWindow!.postMessage({ id: 7, kind: "eml", data: bytes }, "*", [bytes.slice(0)]);
        else if (m.id === 7) { clearTimeout(t); resolve(m); }
      });
      document.body.appendChild(f);
    });
  });
  expect(out).toMatchObject({ ok: true, value: { subject: "Factuur 1" } });
});
