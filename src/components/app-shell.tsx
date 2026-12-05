"use client";
import { BackupNudge } from "@/components/backup-nudge";
import { lockVault, vaultEnabled } from "@/lib/data/vault-session";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useEffect, useSyncExternalStore } from "react";
import { Celebration } from "@/components/celebration";
import { UndoToast } from "@/components/undo-toast";
import { CommandPalette } from "@/components/command-palette";
import { haptic } from "@/lib/celebrate";
import { ThemeToggle } from "@/components/theme-toggle";
import type { SampleKind } from "@/lib/data/seed";
import { TopBar } from "@/components/top-bar";
import { NotificationBell } from "@/components/notification-bell";
import { UserMenu } from "@/components/user-menu";
import { FileText, LayoutDashboard, PiggyBank, Settings, ShieldCheck, Upload } from "lucide-react";
import { MotionConfig, motion } from "framer-motion";
import { actions, hasOwnData, usePersistStatus, useAppState } from "@/lib/data/store";
import { cn } from "@/lib/cn";
import { Sidebar, SidebarFooter, SidebarHeader, SidebarItem, SidebarNav, SidebarSection, SidebarToggle, useSidebar } from "@/components/ui/sidebar";

function Mark({ className }: { className?: string }) {
  return (
    <img src="/logo.jpg" alt="" width={36} height={36} decoding="async" className={cn("rounded-lg object-cover", className)} />
  );
}

import { useRouter } from "next/navigation";
import { useServerSession } from "@/lib/server-auth";
import { MilestoneWatcher } from "@/components/milestone-watcher";
import { GlobalDrop } from "@/components/global-drop";

const PUBLIC_PATHS = new Set(["/", "/log-in", "/sign-up", "/how-it-works", "/privacy", "/terms", "/data", "/help", "/demo", "/phone"]);

const NAV = [
  { href: "/dashboard", label: "Home", icon: LayoutDashboard, match: ["/dashboard", "/pay-run", "/todo"] },
  { href: "/invoices", label: "Bills", icon: FileText, match: ["/invoices", "/vendors"] },
  { href: "/disputes", label: "Disputes", icon: PiggyBank, match: ["/disputes"] },
  { href: "/settings", label: "Settings", icon: Settings, match: ["/settings"] },
];

function Brand() {
  const { collapsed } = useSidebar();
  return (
    <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Overbill dashboard">
      <Mark className="size-7 shrink-0" />
      {!collapsed && <span className="truncate text-base font-semibold tracking-tight">Overbill</span>}
    </Link>
  );
}

function Privacy() {
  const { collapsed } = useSidebar();
  if (collapsed) return <ShieldCheck className="size-4 text-muted-foreground" aria-label="Your data stays in this browser" />;
  return (
    <p className="flex gap-2 text-xs leading-relaxed text-muted-foreground">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden />
      <span>Your data stays in this browser.</span>
    </p>
  );
}

function NavItems({ path, onNavigate }: { path: string; onNavigate?: () => void }) {
  const solid = ["/dashboard", "/invoices", "/vendors"].includes(path); // other screens have their own primary action
  const isActive = (href: string) => path === href || path.startsWith(href + "/");
  const { collapsed } = useSidebar();
  return (
    <>
      <div className="px-2 pb-2">
        <Link
          href="/invoices/new" onClick={onNavigate} title={collapsed ? "Check an invoice" : undefined}
          className={cn("inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50", solid ? "bg-primary text-primary-foreground hover:bg-primary/90" : "border border-border hover:bg-muted")}
        >
          <Upload className="size-4 shrink-0" aria-hidden />
          {!collapsed && <span>Check an invoice</span>}
          {collapsed && <span className="sr-only">Check an invoice</span>}
        </Link>
      </div>
      <SidebarSection label="Menu">
        {NAV.map(({ href, label, icon: Icon, match }) => (
          <SidebarItem key={href} asChild icon={<Icon className="size-[18px]" aria-hidden />} active={match.some(isActive) && path !== "/invoices/new"} label={label} onClick={onNavigate}>
            <Link href={href}>{label}</Link>
          </SidebarItem>
        ))}
      </SidebarSection>
    </>
  );
}

const RAIL_KEY = "overbill:sidebar-collapsed";
const railListeners = new Set<() => void>();
const subscribeRail = (cb: () => void) => { railListeners.add(cb); return () => { railListeners.delete(cb); }; };
let railFallback = false; // used when storage is blocked
const readRail = () => { try { return localStorage.getItem(RAIL_KEY) === "1"; } catch { return railFallback; } };
const setRailed = (v: boolean) => { railFallback = v; try { localStorage.setItem(RAIL_KEY, v ? "1" : "0"); } catch {} railListeners.forEach((l) => l()); };

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const persist = usePersistStatus();
  const appState = useAppState();
  const profile = appState.user;
  const hasSample = appState.invoices.some((i) => i.source === "demo");
  const onSampleProfile = profile.id === "u-demo" && profile.email === "demo@overbill.example";
  // Animate route changes only; the first paint must stay visible in the server HTML (no opacity:0 flash).
  const [firstPath] = useState(path);
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const on = (e: FocusEvent) => setTyping(e.type === "focusin" && e.target instanceof HTMLElement && e.target.matches("input:not([type=checkbox]):not([type=radio]):not([type=file]),textarea"));
    document.addEventListener("focusin", on); document.addEventListener("focusout", on);
    return () => { document.removeEventListener("focusin", on); document.removeEventListener("focusout", on); };
  }, []);
  useEffect(() => { document.documentElement.dataset.hydrated = "1"; }, []);
  const railed = useSyncExternalStore(subscribeRail, () => readRail(), () => false);
  // Server login: the server decides. A missing, expired or half-finished (password only) session is sent to the log-in page.
  const serverSession = useServerSession();
  const router = useRouter();
  const needsLogin = !PUBLIC_PATHS.has(path) && serverSession?.enabled === true && serverSession.stage !== "full";
  useEffect(() => { if (needsLogin) router.replace("/log-in"); }, [needsLogin, router]);
  // Back/forward cache: the browser may restore a frozen copy of a page, decrypted data included, after the vault has locked. Reload instead.
  useEffect(() => {
    // A page restored from the back/forward cache was frozen: it never saw another tab lock the vault or its own idle timer expire, and its
    // in-memory key is still there. So a restored page is always locked first (the key is dropped), then reloaded, whatever isLocked() says.
    const onShow = (e: PageTransitionEvent) => { if (e.persisted && vaultEnabled()) { lockVault(); window.location.reload(); } };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  if (needsLogin) return null; // the proxy already turned away visitors with no cookie; this covers an expired or half-finished session
  if (PUBLIC_PATHS.has(path)) return <MotionConfig reducedMotion="user">{children}</MotionConfig>;

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen lg:flex">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow">Skip to content</a>

        {/* Desktop: collapsible 21st sidebar */}
        <div data-no-print className="sticky top-0 hidden h-screen lg:block">
          <Sidebar aria-label="Primary" width={248} collapsed={railed} onCollapsedChange={setRailed}>
            <SidebarHeader><Brand /><span className="ml-auto flex items-center gap-1"><ThemeToggle /><SidebarToggle /></span></SidebarHeader>
            <SidebarNav><NavItems path={path} /></SidebarNav>
            <SidebarFooter><Privacy /></SidebarFooter>
          </Sidebar>
        </div>

        <div className="min-w-0 flex-1">
          <TopBar />
          {/* Mobile: top bar + sheet */}
          <div data-no-print className="sticky top-0 z-30 flex h-[calc(4rem+env(safe-area-inset-top))] items-center justify-between bg-background px-5 pt-[env(safe-area-inset-top)] lg:hidden">
            <Link href="/dashboard" className="flex min-h-11 items-center gap-2.5"><Mark className="size-7" /><span className="text-base font-semibold tracking-tight">Overbill</span></Link>
            <div className="flex items-center"><ThemeToggle className="soft-pill size-10 rounded-full" /><div className="ml-1"><NotificationBell className="size-10" /></div>
              <div className="ml-2"><UserMenu size={44} /></div></div>
          </div>

          <BackupNudge className="mx-4 mt-2 w-fit lg:hidden" />
          {hasSample && (
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b bg-muted/60 px-4 py-1.5 text-center text-xs text-muted-foreground" role="note" data-testid="demo-banner">
              <span><strong className="text-foreground">Demo data.</strong> <span className="max-sm:sr-only">All vendors and amounts are fictional.</span></span>
              {!hasOwnData(appState) && <label className="inline-flex items-center gap-1.5">Sample set
                <select className="min-h-10 rounded-full border bg-card px-2 text-foreground pointer-coarse:min-h-11 pointer-coarse:text-base" value="" onChange={(e) => { const v = e.target.value; if (v === "blank") actions.removeSample(); else if (v) actions.resetDemo(v as SampleKind); }}>
                  <option value="">Switch…</option><option value="demo">Full demo</option><option value="creep">Rate creep</option><option value="empty">Empty state</option><option value="history">Price history</option><option value="clean">Nothing wrong</option><option value="duplicate">Duplicate line</option><option value="taxerror">Tax error</option><option value="dispute">Disputed and refunded</option><option value="blank">Blank</option>
                </select>
              </label>}
              <button type="button" onClick={() => actions.removeSample()} className="inline-flex min-h-10 cursor-pointer items-center rounded-full border px-4 text-xs pointer-coarse:min-h-11 font-semibold text-foreground hover:bg-muted">Remove sample data</button>
              {onSampleProfile && <Link href="/sign-up" className="inline-flex min-h-10 items-center pointer-coarse:min-h-11 rounded-full bg-green-700 px-4 text-xs font-semibold text-white hover:bg-green-800">Sign up to save your own</Link>}
            </div>
          )}
          {persist.saveFailed && <div role="alert" className="border-b border-bad-line bg-bad-bg px-4 py-2 text-center text-xs text-bad"><strong>Couldn’t save to this browser</strong> (storage full or blocked). Recent changes will be lost when you close this tab. Export a copy from Settings to keep your data.</div>}
          {persist.dropped > 0 && <div role="status" className="border-b border-warn-line bg-warn-bg px-4 py-2 text-center text-xs text-warn">{persist.dropped} saved record{persist.dropped === 1 ? " was" : "s were"} invalid and skipped when loading.</div>}

          <main id="main" className="mx-auto w-full max-w-[1180px] px-5 pt-6 pb-28 sm:px-6 lg:px-10 lg:py-8">
            <motion.div
              key={path}
              // First paint: a CSS entrance (never leaves server HTML invisible). Later route changes: Framer.
              className={path === firstPath ? "animate-in fade-in slide-in-from-bottom-2 duration-500 fill-mode-both" : undefined}
              initial={path === firstPath ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            >
              {children}
            </motion.div>
          </main>

          <Celebration />
          <UndoToast />
          <CommandPalette />
          <GlobalDrop />
          <MilestoneWatcher />
          <nav aria-label="Main" data-typing={typing} className="fixed inset-x-4 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 flex items-center justify-between rounded-full transition-transform duration-200 data-[typing=true]:translate-y-[200%] bg-card/95 p-1.5 shadow-[0_12px_32px_-8px_rgb(0_0_0/0.35)] ring-1 ring-border backdrop-blur lg:hidden">
            {[NAV[0], NAV[1], { href: "/invoices/new", label: "Check", icon: Upload, match: ["/invoices/new"] }, NAV[2], NAV[3]].map((n) => {
              const active = n.href === "/invoices/new" ? path === n.href : n.match.some((m) => path.startsWith(m)) && path !== "/invoices/new";
              return (
                <Link key={n.href} href={n.href} onClick={() => haptic(6)} aria-current={active ? "page" : undefined} aria-label={n.href === "/invoices/new" ? "Check a bill" : undefined} className={cn("relative flex h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-full transition-colors", n.href === "/invoices/new" ? "-mt-5 text-primary-foreground" : active ? "text-white" : "text-muted-foreground active:bg-muted")}>
                  {n.href === "/invoices/new" && <span aria-hidden className="absolute top-0 left-1/2 size-14 -translate-x-1/2 rounded-full bg-primary shadow-[0_8px_20px_-4px_rgb(0_0_0/0.45)] ring-4 ring-card" />}
                  {active && n.href !== "/invoices/new" && <motion.span layoutId="bottom-pill" className="absolute inset-0 rounded-full bg-selected shadow-md" transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
                  <n.icon className="relative size-5" aria-hidden />
                  <span className="relative text-xs leading-none font-medium">{n.label}</span>
                </Link>
              );
            })}
          </nav>

        </div>
      </div>
    </MotionConfig>
  );
}
