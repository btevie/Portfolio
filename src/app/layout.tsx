import { DevSupport } from "@/components/dev-support";
import type { Metadata, Viewport } from "next";
import { Fira_Code, Fredoka, Nunito } from "next/font/google";
import "./globals.css";
import { AppShell } from "@/components/app-shell";
import { PwaRegister } from "@/components/pwa-register";
import { MirrorRestore } from "@/components/mirror-restore";
import { LockGate } from "@/components/lock-gate";
import { SecurityBootstrap } from "@/components/security-bootstrap";
import { PrivacyGuard } from "@/components/privacy-mode";
import { StorageGate } from "@/components/storage-gate";
import { cn } from "@/lib/utils";
import { headers } from "next/headers";

const body = Nunito({ subsets: ["latin"], variable: "--font-body" });
const display = Fredoka({ subsets: ["latin"], variable: "--font-display" });
const firaCode = Fira_Code({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-fira-code" });

const siteUrl = (() => { try { return process.env.OVERBILL_PUBLIC_URL ? new URL(process.env.OVERBILL_PUBLIC_URL) : undefined; } catch { return undefined; } })();

export const metadata: Metadata = {
  ...(siteUrl ? { metadataBase: siteUrl } : {}),
  title: { default: "Overbill", template: "%s · Overbill" },
  description: "Know what changed, what looks wrong, and what you could be overpaying, before you pay.",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Overbill", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
  openGraph: { title: "Overbill", description: "Know what changed, what looks wrong, and what you could be overpaying, before you pay.", siteName: "Overbill", type: "website", images: [{ url: "/logo.jpg", width: 1024, height: 1024, alt: "Overbill" }] },
  twitter: { card: "summary", title: "Overbill", description: "Check invoices for overcharges before you pay.", images: ["/logo.jpg"] },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#e9f4ea", colorScheme: "dark light" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined; // per-request CSP nonce set in proxy.ts (also makes pages render per request)
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning className={cn("h-full", "antialiased", "font-sans", body.variable, firaCode.variable, display.variable)}>
      <head suppressHydrationWarning>{/* Blocking on purpose: sets the theme before first paint. Same-origin file, nonce-checked by the CSP. */}{/* eslint-disable @next/next/no-sync-scripts */}
        <script nonce={nonce} src="/tt-init.js" suppressHydrationWarning />
        <script nonce={nonce} src="/theme-init.js" suppressHydrationWarning />{/* eslint-enable @next/next/no-sync-scripts */}</head>
      <body className="min-h-full">
        <LockGate>
          <StorageGate>
            <DevSupport />
            <SecurityBootstrap />
            <PrivacyGuard />
            <AppShell>{children}</AppShell>
            <PwaRegister />
            <MirrorRestore />
          </StorageGate>
        </LockGate>
      </body>
    </html>
  );
}
