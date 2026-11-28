import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), interest-cohort=()" },
        { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" }, // ignored over plain http; applies when served via HTTPS
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
      ],
    }];
  },
};

export default nextConfig;
