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
    `img-src 'self' data: blob: https://lh3.googleusercontent.com`,
    ...(google ? ["frame-src https://accounts.google.com/gsi/"] : []),
    "font-src 'self' data:",
    `connect-src 'self' http://localhost:11434 http://127.0.0.1:11434${isDev ? " ws: wss:" : ""}${google ? " https://accounts.google.com/gsi/" : ""}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [{ source: "/((?!_next/static|_next/image|favicon.ico|ocr/).*)", missing: [{ type: "header", key: "next-router-prefetch" }, { type: "header", key: "purpose", value: "prefetch" }] }],
};
