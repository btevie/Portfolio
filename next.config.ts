import type { NextConfig } from "next";
import { NOINDEX_SOURCE } from "./src/lib/seo";

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_APP_VERSION: process.env.npm_package_version ?? "dev" },
  devIndicators: false, // the floating "N" badge looked like a second profile and covered the sidebar footer
  async redirects() {
    return [{ source: "/how-it-works", destination: "/", permanent: false }, { source: "/recovery", destination: "/disputes", permanent: false }, { source: "/money", destination: "/outlook", permanent: false }];
  },
  poweredByHeader: false, // no "X-Powered-By: Next.js" banner
  productionBrowserSourceMaps: false, // never ship readable source to browsers
  // Import only the icons and animation modules that are used, instead of whole barrel files.
  experimental: { optimizePackageImports: ["lucide-react", "framer-motion", "recharts", "@base-ui/react"] },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Invoices are sensitive: never let them be framed or sniffed, and keep referrers private.
  async headers() {
    return [
      // Only the public pages may be indexed. The header also covers API replies and files, which carry no meta tag.
      { source: NOINDEX_SOURCE, headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }] },
      {
        // Everything except the parser sandbox (below).
        source: "/((?!sandbox/).*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          // Every sensor and device API is off. Passkeys (WebAuthn) stay available to this site only, for the optional hardware-backed lock.
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), hid=(), midi=(), display-capture=(), accelerometer=(), gyroscope=(), magnetometer=(), xr-spatial-tracking=(), idle-detection=(), screen-wake-lock=(), clipboard-read=(self), autoplay=(), encrypted-media=(), picture-in-picture=(), sync-xhr=(), publickey-credentials-create=(self), publickey-credentials-get=(self)" },
          { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }, // ignored over plain http; applies when served via HTTPS
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ],
      },
      {
        // Brand art, screenshots and the offline OCR/PDF engines rarely change: serve them from cache for a day, refresh quietly after.
        source: "/:path(owl\\.png|logo\\.jpg|ghost\\.png|icon-.*\\.png|screens/.*|ocr/.*|pdf\\.worker\\.min\\.mjs)",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
      {
        // The null-origin parser frame (public/sandbox). It may be framed by this site only, may load only its own script, and can
        // make no requests at all. CORP is cross-origin because a sandboxed frame without allow-same-origin counts as another origin.
        source: "/sandbox/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'none'; script-src 'self'; worker-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cross-Origin-Resource-Policy", value: "cross-origin" },
          { key: "Cache-Control", value: "no-store, max-age=0, must-revalidate" },
        ],
      },
    ];
  },
};

export default nextConfig;
