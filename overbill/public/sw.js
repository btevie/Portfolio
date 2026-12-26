/* Overbill service worker: lets the app open offline. It only caches pages and static files from this same origin,
 * never anything you typed or uploaded (that lives in the browser's own storage, not in these caches). */
const VERSION = "overbill-v9"; // bumped so every older cache is deleted on activate
const PAGES = `${VERSION}-pages`;
const STATIC = `${VERSION}-static`;
// Files shared into the app wait here only until the "Check a bill" screen picks them up, which deletes them.
const SHARED = "overbill-shared";
// The text reader and its language files are large, so they outlive a new version (and are still refreshed in the background).
const OCR = "overbill-ocr";

// Each saved page is useless without its scripts and styles, so the ones it names are saved with it.
const precache = async (path) => {
  const res = await fetch(path);
  if (!res.ok) return;
  const html = await res.clone().text();
  await (await caches.open(PAGES)).put(path, res);
  const files = await caches.open(STATIC);
  await Promise.all([...new Set(html.match(/\/_next\/static\/[^"'\\\s]+\.(?:js|css|woff2)/g) || [])].map((u) => files.add(u).catch(() => {})));
};

self.addEventListener("install", (event) => {
  event.waitUntil(Promise.all(["/dashboard", "/invoices", "/invoices/new", "/disputes", "/settings", "/offline.html"].map((u) => precache(u).catch(() => {}))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION) && k !== SHARED && k !== OCR).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method === "POST" && new URL(req.url).pathname === "/share-target") {
    event.respondWith((async () => {
      // A share from another app has no referrer. A form posted by another website is turned away with nothing kept.
      if (req.referrer && req.referrer.startsWith("http") && new URL(req.referrer).origin !== self.location.origin) return Response.redirect("/invoices/new", 303);
      const files = (await req.formData()).getAll("files").filter((f) => typeof f !== "string").slice(0, 10);
      await caches.delete(SHARED);
      const box = await caches.open(SHARED);
      await Promise.all(files.map((f, i) => box.put(`/shared/${i}`, new Response(f, { headers: { "content-type": f.type, "x-name": encodeURIComponent(f.name) } }))));
      return Response.redirect("/invoices/new?shared=1", 303);
    })());
    return;
  }
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Pages: network first so you always see the latest, the cached copy when you are offline.
  if (req.mode === "navigate") {
    event.respondWith(
      (() => {
        const live = fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(PAGES).then((c) => c.put(req, copy)); } return res; });
        event.waitUntil(live.catch(() => {}));
        // A connection that stalls is as bad as none: after 2.5 s use the saved copy of this page, if there is one.
        const saved = new Promise((resolve) => setTimeout(async () => { const hit = await caches.match(req); if (hit) resolve(hit); }, 2500));
        return Promise.race([live, saved]);
      })()
        .catch(async () => (await caches.match(req)) || (await caches.match(req, { ignoreSearch: true })) || (await caches.match("/offline.html")) || new Response("You are offline, and this page has not been opened before.", { status: 503, headers: { "content-type": "text/plain" } })),
    );
    return;
  }

  // Built files, icons and the PDF reader: cache first, refreshed in the background.
  if (url.pathname.startsWith("/_next/static/") || /\.(?:png|jpe?g|svg|ico|woff2?|mjs|js|css|wasm|gz|traineddata|webmanifest)$/.test(url.pathname) || url.pathname.startsWith("/ocr/")) {
    event.respondWith(
      caches.open(url.pathname.startsWith("/ocr/") ? OCR : STATIC).then(async (cache) => {
        const hit = await cache.match(req);
        const refresh = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => hit);
        return hit || refresh;
      }),
    );
  }
});
