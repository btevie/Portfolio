import { NextRequest, NextResponse } from "next/server";
import { isMissingSeoPath, isSeoPath } from "@/lib/seo/routes";

/**
 * Strict, nonce-based Content Security Policy. Scripts run only if they carry this request's nonce ('strict-dynamic' lets
 * those trusted scripts load their own chunks), so injected inline scripts and event handlers are blocked.
 * Styles keep 'unsafe-inline' because React and the chart library set style attributes; styles cannot run code.
 */
const OPEN_PATHS = new Set(["/", "/log-in", "/sign-up", "/how-it-works", "/privacy", "/terms", "/data", "/help", "/demo", "/phone", "/pricing"]);

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV !== "production";
  const google = !!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  // Ollama on this computer is reachable from the page only when the owner switched the local AI reader on (always in dev).
  const localAi = isDev || process.env.OVERBILL_LOCAL_AI === "1";
  // Cloudflare's bot check, only when the login server has it switched on.
  const turnstile = process.env.OVERBILL_SERVER_AUTH === "1" && !!process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ? " https://challenges.cloudflare.com" : "";
  const frames = `${google ? " https://accounts.google.com/gsi/" : ""}${turnstile}`;
  // The private medical audit page makes no requests at all: a script that tried to send data out would be blocked by the browser.
  const noNetwork = request.nextUrl.pathname.startsWith("/medical-audit");
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'unsafe-inline'${google ? " https://accounts.google.com/gsi/style" : ""}`,
    `img-src 'self' data: blob:${google ? " https://lh3.googleusercontent.com" : ""}`,
    ...(frames ? [`frame-src 'self'${frames}`] /* 'self' keeps the email parser frame working */ : []),
    "font-src 'self' data:",
    noNetwork ? (isDev ? "connect-src 'self' ws: wss:" /* dev server reload only */ : "connect-src 'none'") : `connect-src 'self'${localAi ? " http://localhost:11434 http://127.0.0.1:11434" : ""}${isDev ? " ws: wss:" : ""}${google ? " https://accounts.google.com/gsi/" : ""}${turnstile}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // Strings can no longer reach HTML, script or script-URL sinks except through the default policy in /tt-init.js.
    // Not in dev: React's dev build runs code from strings to rebuild call stacks, which Trusted Types would block. Production never does.
    ...(isDev ? [] : ["require-trusted-types-for 'script'", "trusted-types default nextjs#bundler"]),
  ].join("; ");
  // Server login (opt-in): a page that is not public needs a session cookie. This is only a quick turn-away; the server checks the session itself.
  if (process.env.OVERBILL_SERVER_AUTH === "1") {
    const p = request.nextUrl.pathname;
    const open = OPEN_PATHS.has(p) || isSeoPath(p) || isMissingSeoPath(p) || p === "/llms.txt" || p === "/robots.txt" || p === "/sitemap.xml" || p.startsWith("/api/auth/") || p === "/api/inbox/inbound" || p === "/api/gmail/callback" || p === "/api/breach" || p === "/api/health" || p === "/manifest.webmanifest"
      // Files from public/ (scripts, images): the sign-in pages need them before anyone has a session.
      || /^\/[\w.-]+\.(js|mjs|png|jpg|svg|ico)$/.test(p) || /^\/(brand|scene|screens)\//.test(p);
    const cookie = request.cookies.get(process.env.NODE_ENV === "production" ? "__Host-session" : "ob_session");
    if (!open && !cookie) { const r = NextResponse.redirect(new URL("/log-in", request.url)); r.headers.set("Cache-Control", "no-store"); r.headers.set("Content-Security-Policy", csp); return r; }
  }
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  // An unknown search-page address goes to the ordinary 404: a notFound() thrown inside a page builds its error shell in the browser, which Trusted Types blocks.
  const init = { request: { headers: requestHeaders } };
  const response = isMissingSeoPath(request.nextUrl.pathname) ? NextResponse.rewrite(new URL("/_missing", request.url), init) : NextResponse.next(init);
  response.headers.set("Content-Security-Policy", csp);
  // Keeps invoices and medical bills out of the browser's HTTP and disk caches. This does NOT reliably keep a page out of the back/forward
  // cache (Chrome allows some no-store pages in it), so a restored page is locked and reloaded by the `pageshow` handler in app-shell.tsx.
  response.headers.set("Cache-Control", "no-store, max-age=0, must-revalidate");
  return response;
}

export const config = {
  matcher: [{ source: "/((?!_next/static|_next/image|favicon.ico|ocr/|sandbox/).*)", missing: [{ type: "header", key: "next-router-prefetch" }, { type: "header", key: "purpose", value: "prefetch" }] }],
};
