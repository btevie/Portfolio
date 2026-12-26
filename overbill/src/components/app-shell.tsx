"use client";
import { StorageBanner } from "@/components/storage-banner";
import { hasSensitiveData } from "@/lib/data/sensitive";
import { dropSampleFromEndedVisit } from "@/lib/data/sample-visit";
import { isSignedOut, subscribeSignedOut } from "@/lib/data/signed-out";
import { TabConflictBanner } from "@/components/tab-conflict-banner";
import { useCalm } from "@/lib/prefs";
import { downloadBlob } from "@/lib/download";
import { markBackedUp } from "@/lib/backup";
import { BackupNudge } from "@/components/backup-nudge";
import { lockVault, vaultEnabled } from "@/lib/data/vault-session";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useEffect, useMemo, useSyncExternalStore } from "react";
import { useAudited } from "@/lib/data/hooks";
import { nextActions } from "@/lib/data/selectors";
import { SIDEBAR, onScreen, route } from "@/lib/nav";
import { Celebration } from "@/components/celebration";
import { Toaster } from "@/components/toaster";
import { PayGuard } from "@/components/pay-guard";
import { Shortcuts } from "@/components/shortcuts";
import { PrivacyToggle } from "@/components/privacy-mode";
import { QuickStrip } from "@/components/pins";
import { CommandPalette, openPalette } from "@/components/command-palette";
import { haptic } from "@/lib/celebrate";
import { HapticsBridge } from "@/components/haptics-bridge";
import { useLowPower } from "@/lib/low-power";
import { ThemeToggle } from "@/components/theme-toggle";
import { Greeting } from "@/components/greeting";
import { HomeMenu } from "@/components/home-menu";
import type { SampleKind } from "@/lib/data/seed";
import { TopBar } from "@/components/top-bar";
import { NotificationBell } from "@/components/notification-bell";
import { UserMenu } from "@/components/user-menu";
import { ListChecks, Search, ShieldCheck, Upload } from "lucide-react";
import { CuteBills, CuteChat, CuteHome, CutePurse, CuteScan, CuteSliders } from "@/components/ui/cute-icons";
import { MotionConfig, motion } from "framer-motion";
import { actions, hasOwnData, usePersistStatus, useAppState } from "@/lib/data/store";
import { cn } from "@/lib/cn";
import { Sidebar, SidebarFooter, SidebarHeader, SidebarItem, SidebarNav, SidebarSection, SidebarToggle, useSidebar } from "@/components/ui/sidebar";

function Mark({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- small local icon
    <img src="/owl.png" alt="" width={36} height={36} decoding="async" className={cn("owl-mascot object-contain", className)} />
  );
}

import { useRouter } from "next/navigation";
import { useServerSession } from "@/lib/server-auth";
import { MilestoneWatcher } from "@/components/milestone-watcher";
import { GlobalDrop } from "@/components/global-drop";
import { Slot } from "@/components/ui/slot";
import { Skeleton } from "@/components/ui/skeleton";
import { RouteProgress } from "@/components/ui/route-progress";
import { PullToRefresh } from "@/components/ui/pull-to-refresh";
import { flushSave } from "@/lib/data/store";
import { notify } from "@/lib/toast";

import { LockRequired, useLockNeeded } from "@/components/lock-required";

const ICONS = { home: CuteHome, bills: CuteBills, todo: ListChecks, outlook: CutePurse, disputes: CuteChat, settings: CuteSliders } as const;
const NAV = SIDEBAR.map(({ id, also }) => ({ id, href: route(id).href, label: route(id).label, icon: ICONS[id], match: [route(id).href, ...also] as string[] }));
const navItem = (id: (typeof SIDEBAR)[number]["id"]) => NAV.find((n) => n.id === id)!;

const PUBLIC_PATHS = new Set(["/", "/log-in", "/sign-up", "/methodology", "/privacy", "/terms", "/data", "/help", "/demo", "/phone", "/pricing", "/buy"]);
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
  const sample = useAppState().invoices.some((i) => i.source === "demo");
  const text = sample ? "Sample data is erased when you log out or close this tab." : "Your data stays in this browser.";
  const { collapsed } = useSidebar();
  if (collapsed) return <ShieldCheck className="size-4 text-muted-foreground" aria-label={text} />;
  return (
    <p className="flex gap-2 text-xs leading-relaxed text-muted-foreground">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden />
      <span>{text}</span>
    </p>
  );
}

/** Outlook and Disputes only make sense once there is a bill to look at: a brand new, empty profile sees the short menu. */
const LATER = new Set(["/todo", "/outlook", "/disputes"]);
/** How many things are waiting, the same number Home's "See all" shows. */
function TodoCount() {
  const { state, audits } = useAudited();
  const n = useMemo(() => nextActions(state, audits).length, [state, audits]);
  return n ? <span className="num rounded-full bg-muted px-1.5 text-xs font-semibold text-foreground">{n}</span> : null;
}

function NavItems({ path, locked, onNavigate }: { path: string; locked: boolean; onNavigate?: () => void }) {
  const started = useAppState().invoices.length > 0;
  const solid = ["/dashboard", "/invoices", "/vendors"].includes(path); // other screens have their own primary action
  const isActive = (href: string) => onScreen(path, href);
  const { collapsed } = useSidebar();
  return (
    <>
      <div className="px-2 pb-2">
        <Link
          href="/invoices/new" onClick={onNavigate} data-detent title={collapsed ? "Check a bill" : undefined}
          className={cn("inline-flex h-9 w-full items-center justify-center gap-2 rounded-full px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50", solid ? "bg-[var(--btn-blue,var(--primary))] text-[var(--btn-blue-fg,var(--primary-foreground))] hover:brightness-95" : "border border-border hover:bg-muted")}
        >
          <CuteScan className="size-4 shrink-0" aria-hidden />
          {!collapsed && <span>Check a bill</span>}
          {collapsed && <span className="sr-only">Check a bill</span>}
        </Link>
      </div>
      <SidebarSection label="Menu">
        {NAV.filter((n) => started || !LATER.has(n.href)).map(({ id, href, label, icon: Icon, match }) => (
          <SidebarItem key={href} asChild icon={<Icon className="size-[18px]" aria-hidden />} active={match.some(isActive) && path !== "/invoices/new"} label={label} badge={id === "todo" && !locked ? <TodoCount /> : undefined} onClick={onNavigate}>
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
const setRailed = (v: boolean) => { railFallback = v; try { localStorage.setItem(RAIL_KEY, v ? "1" : "0"); } catch { /* storage blocked: the choice still applies until the tab closes */ } railListeners.forEach((l) => l()); };

/** The sample-data notice. One line on a phone, with its controls a tap away. */
function SampleBar({ canSwitch, canSignUp, hasOwnBills }: { canSwitch: boolean; canSignUp: boolean; hasOwnBills: boolean }) {
  const [open, setOpen] = useState(false);
  const pill = "inline-flex min-h-10 cursor-pointer items-center rounded-full bg-card px-4 text-xs font-semibold text-foreground pointer-coarse:min-h-11";
  return (
    <div className="mx-5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-lg bg-muted py-0 pr-1 pl-2.5 text-[11px] sm:mt-0 sm:py-0.5 text-muted-foreground sm:mx-6 lg:mx-10 lg:mt-4" role="note" data-testid="demo-banner" data-no-print>
      <span><strong className="text-foreground">Sample bills.</strong> <span className="max-sm:sr-only">{hasOwnBills ? "Fictional examples are kept separate from your bills." : "All vendors and amounts are fictional."}</span></span>
      {canSwitch && <button type="button" aria-expanded={open} aria-controls="sample-options" onClick={() => setOpen((o) => !o)} className="min-h-9 cursor-pointer px-2 text-[11px] font-semibold text-foreground underline underline-offset-2">{open ? "Close options" : "Options"}</button>}
      <div id="sample-options" className={cn("w-full flex-wrap items-center gap-2 pb-1 sm:w-auto sm:pb-0", open && "flex", !open && "hidden")}>
        {canSwitch && <label className="inline-flex items-center gap-1.5">Sample set
          <select className="min-h-10 rounded-full border bg-card px-3 text-foreground pointer-coarse:min-h-11" value="" onChange={(e) => { const v = e.target.value; if (v === "blank") actions.removeSample(); else if (v) actions.resetDemo(v as SampleKind); }}>
            <option value="">Switch…</option><option value="demo">Full demo</option><option value="history">Price history</option><option value="clean">Nothing wrong</option><option value="duplicate">Duplicate line</option><option value="taxerror">Tax error</option><option value="dispute">Disputed and refunded</option><option value="blank">Blank</option>
          </select>
        </label>}
      </div>
      <button type="button" onClick={() => actions.removeSample()} className={pill}>Remove sample data</button>
      {canSignUp && hasOwnBills && <Link href="/sign-up" className="inline-flex min-h-8 items-center rounded-full bg-primary px-3 text-[11px] font-semibold text-primary-foreground pointer-coarse:min-h-9">Sign up to save your own</Link>}
    </div>
  );
}

const subscribeNever = () => () => {};

export function AppShell({ children, serverAuth = false }: { children: React.ReactNode; serverAuth?: boolean }) {
  const path = usePathname();
  const slow = useLowPower(); // Low Power Mode or a nearly empty battery: the same quiet look as "Reduce motion", without changing the person's setting
  const motionPref = useCalm() || slow ? "always" as const : "user" as const;
  const persist = usePersistStatus();
  const appState = useAppState();
  const profile = appState.user;
  const hasSample = appState.invoices.some((i) => i.source === "demo");
  useEffect(() => { void dropSampleFromEndedVisit(); }, []);
  const onSampleProfile = profile.id === "u-demo" && profile.email === "demo@overbill.example";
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
  const signedOut = useSyncExternalStore(subscribeSignedOut, isSignedOut, () => false) && !serverAuth && serverSession?.enabled !== true;
  const needsLogin = !PUBLIC_PATHS.has(path) && (signedOut || (serverSession?.enabled === true && serverSession.stage !== "full"));
  useEffect(() => { if (needsLogin) router.replace("/log-in"); }, [needsLogin, router]);
  // Back/forward cache: the browser may restore a frozen copy of a page, decrypted data included, after the vault has locked. Reload instead.
  // The server only knows the sample bills. Until this browser has read its own data, show nothing rather than someone else's totals.
  const onClient = useSyncExternalStore(subscribeNever, () => true, () => false);
  useEffect(() => {
    // A page restored from the back/forward cache was frozen: it never saw another tab lock the vault or its own idle timer expire, and its
    // in-memory key is still there. So a restored page is always locked first (the key is dropped), then reloaded, whatever isLocked() says.
    const onShow = (e: PageTransitionEvent) => { if (e.persisted && vaultEnabled()) { lockVault(); window.location.reload(); } };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  // Real bills stay out of sight until the device lock is on. The page body, search, bell, pins and counts all follow the same answer.
  // `serverAuth` comes with the page, so the answer is known before the session check returns (and when that check fails).
  const lockRule = (serverAuth || serverSession?.enabled === true) && hasSensitiveData(appState);
  const lockNeeded = useLockNeeded(lockRule);
  if (needsLogin) return null; // the proxy already turned away visitors with no cookie; this covers an expired or half-finished session
  if (PUBLIC_PATHS.has(path)) return <MotionConfig reducedMotion={motionPref}>{children}</MotionConfig>;

  return (
    <MotionConfig reducedMotion={motionPref}>
      <HapticsBridge />
      <RouteProgress />
      <div className="min-h-dvh lg:flex">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow">Skip to content</a>

        {/* Desktop: collapsible 21st sidebar */}
        <div data-no-print className="sticky top-0 hidden h-dvh lg:block">
          <Sidebar aria-label="Primary" width={248} collapsed={railed} onCollapsedChange={setRailed}>
            <SidebarHeader><Brand /><span className="ml-auto flex items-center gap-1"><ThemeToggle /><SidebarToggle /></span></SidebarHeader>
            <SidebarNav><NavItems path={path} locked={lockNeeded} /></SidebarNav>
            <SidebarFooter className="pb-14"><Privacy /></SidebarFooter>{/* the bottom strip stays empty: browsers show hovered link addresses there */}
          </Sidebar>
        </div>

        <div className="min-w-0 flex-1">
          <PullToRefresh onRefresh={() => { flushSave(); router.refresh(); notify({ message: "Up to date. Everything is saved on this device.", tone: "ok" }); }}>
          <TopBar locked={lockNeeded} />
          {/* Mobile header, the same on every screen: menu, greeting, bell, profile. */}
          <div data-no-print className="sticky top-0 z-30 flex h-[calc(4rem+env(safe-area-inset-top))] items-center justify-between gap-3 bg-background px-5 pt-[env(safe-area-inset-top)] lg:hidden">
            <div className="flex min-w-0 items-center gap-2"><HomeMenu /><Link href="/dashboard" aria-label="Overbill home" className="grid size-11 shrink-0 place-items-center max-[399px]:hidden"><Mark className="size-9" /></Link><Greeting short className="min-w-0 text-sm" /></div>
            <div className="flex shrink-0 items-center gap-2">{!lockNeeded && <button type="button" aria-label="Search" onClick={() => openPalette()} className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full bg-card"><Search className="size-5" aria-hidden /></button>}{path !== "/dashboard" && <PrivacyToggle className="size-10 bg-card" />}{!lockNeeded && <NotificationBell className="size-10 bg-card" />}<UserMenu size={40} /></div>
          </div>

          <BackupNudge className="mx-4 mt-2 w-fit lg:hidden" />
          <Slot>{onClient && hasSample ? <div className={path === "/dashboard" ? "max-lg:hidden" : undefined}><SampleBar canSwitch={!hasOwnData(appState)} canSignUp={onSampleProfile} hasOwnBills={hasOwnData(appState)} /></div> : null}</Slot>
          {!lockNeeded && <QuickStrip path={path} />}
          <Slot>{persist.saveFailed ? <div role="alert" className="border-b border-bad-line bg-bad-bg px-4 py-2 text-center text-xs text-bad"><strong>Couldn’t save to this browser</strong> (storage full or blocked). Recent changes will be lost when you close this tab. <button type="button" onClick={() => void Promise.all([import("@/lib/guard/sovereignty"), import("@/lib/subs/store"), import("@/lib/money/store"), import("@/lib/leverage-store")]).then(([w, subs, money, lev]) => { downloadBlob(w.workspaceFile(appState, subs.subActions.read(), money.getMoneyState(), lev.leverageSnapshot()), "overbill-backup.json", "application/json"); markBackedUp(); })} className="ml-1 min-h-8 cursor-pointer font-semibold underline underline-offset-2">Download a copy now</button>, then free space by deleting old bills or clearing other site data.</div> : null}</Slot>
          <TabConflictBanner />
          <StorageBanner />
          <Slot>{persist.dropped > 0 ? <div role="status" className="border-b border-warn-line bg-warn-bg px-4 py-2 text-center text-xs text-warn">{persist.dropped} saved record{persist.dropped === 1 ? " was" : "s were"} invalid and skipped when loading.</div> : null}</Slot>

          <main id="main" className="mx-auto w-full max-w-[1180px] px-5 pt-3 pb-32 sm:px-6 lg:px-10 lg:pt-8 lg:pb-16">
            <div key={path} className="slide-in-r"><LockRequired active={path !== "/settings" && lockRule}>{onClient ? children : <div role="status" aria-busy="true" aria-label="Loading" className="space-y-4"><Skeleton className="h-9 w-48 rounded-full" /><Skeleton className="h-40 rounded-2xl" /><Skeleton className="h-24 rounded-2xl" /></div>}</LockRequired></div>
          </main>

          <Celebration />
          <Toaster />
          <PayGuard />
          <Shortcuts />
          {!lockNeeded && <CommandPalette />}
          <GlobalDrop />
          <MilestoneWatcher />
          <nav aria-label="Main" data-typing={typing} className="fixed inset-x-4 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 flex items-center justify-between rounded-full transition-transform duration-200 data-[typing=true]:translate-y-[200%] bg-nav p-1.5 shadow-lg lg:hidden">
            {[{ ...navItem("home"), match: ["/dashboard", "/pay-run", "/close", "/books", "/forensics", "/todo", "/triage", "/findings"] }, navItem("bills"), { href: "/invoices/new", label: "Check", icon: CuteScan, match: ["/invoices/new"] }, navItem("outlook"), navItem("disputes")].map((n) => {
              const active = n.href === "/invoices/new" ? path === n.href : n.match.some((m) => onScreen(path, m)) && path !== "/invoices/new";
              return (
                <Link key={n.href} href={n.href} onClick={() => haptic(6)} aria-current={active ? "page" : undefined} aria-label={n.href === "/invoices/new" ? "Check a bill" : undefined} className={cn("relative flex h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-full transition-colors", n.href === "/invoices/new" ? "-mt-5 text-[var(--btn-blue-fg,var(--primary-foreground))]" : active ? "text-btn-ink" : "text-nav-muted")}>
                  {n.href === "/invoices/new" && <span aria-hidden className="absolute top-0 left-1/2 size-14 -translate-x-1/2 rounded-full bg-[var(--btn-blue,var(--primary))] ring-4 ring-background" />}
                  {active && n.href !== "/invoices/new" && <motion.span layoutId="bottom-pill" className="absolute inset-0 rounded-full bg-[var(--btn-blue,var(--primary))]" transition={{ type: "spring", stiffness: 500, damping: 36 }} />}
                  <n.icon className="relative size-6" aria-hidden />
                  <span className="relative text-xs leading-none font-medium">{n.label}</span>
                </Link>
              );
            })}
          </nav>
          </PullToRefresh>
        </div>
      </div>
    </MotionConfig>
  );
}
