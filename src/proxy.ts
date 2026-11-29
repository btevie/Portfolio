import { NextRequest, NextResponse } from "next/server";

/**
 * Strict, nonce-based Content Security Policy. Scripts run only if they carry this request's nonce ('strict-dynamic' lets
 * those trusted scripts load their own chunks), so injected inline scripts and event handlers are blocked.
 * Styles keep 'unsafe-inline' because React and the chart library set style attributes; styles cannot run code.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const isDev = process.env.NODE_ENV !== "production";
  const google = !!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' 'unsafe-inline'${google ? " https://accounts.google.com/gsi/style" : ""}`,
    `img-src 'self' data: blob:${google ? " https://lh3.googleusercontent.com" : ""}`,
    ...(google ? ["frame-src 'self' https://accounts.google.com/gsi/"] /* 'self' keeps the email parser frame working */ : []),
    "font-src 'self' data:",
    `connect-src 'self' http://localhost:11434 http://127.0.0.1:11434${isDev ? " ws: wss:" : ""}${google ? " https://accounts.google.com/gsi/" : ""}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    // Strings can no longer reach HTML, script or script-URL sinks except through the default policy in /tt-init.js.
    // Not in dev: React's dev build runs code from strings to rebuild call stacks, which Trusted Types would block. Production never does.
    ...(isDev ? [] : ["require-trusted-types-for 'script'", "trusted-types default nextjs#bundler"]),
  ].join("; ");
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  // Keeps invoices and medical bills out of the browser's HTTP and disk caches. This does NOT reliably keep a page out of the back/forward
  // cache (Chrome allows some no-store pages in it), so a restored page is locked and reloaded by the `pageshow` handler in app-shell.tsx.
  response.headers.set("Cache-Control", "no-store, max-age=0, must-revalidate");
  return response;
}

export const config = {
  matcher: [{ source: "/((?!_next/static|_next/image|favicon.ico|ocr/|sandbox/).*)", missing: [{ type: "header", key: "next-router-prefetch" }, { type: "header", key: "purpose", value: "prefetch" }] }],
};
