"use client";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Database, FlaskConical, ImagePlus, UserRound, Settings, Store, LockKeyhole, Rows3, Keyboard } from "lucide-react";
import { lockNow } from "@/components/lock-gate";
import { vaultEnabled } from "@/lib/data/vault-session";
import { DENSITIES, setDensity, useDensity } from "@/lib/prefs";
import { openShortcuts } from "@/components/shortcuts";
import { Avatar } from "@/components/avatar";
import { ThemeMenuItem } from "@/components/theme-toggle";
import { ProfilePictureDialog } from "@/components/profile-picture-dialog";
import { Button, Modal } from "@/components/ui";
import { actions, hasOwnData, useAppState } from "@/lib/data/store";
import { authPost, useServerSession } from "@/lib/server-auth";
import { notify } from "@/lib/toast";

/** Profile picture button at the top right. Opens a small menu: change picture, settings, your data, log out. */
export function UserMenu({ size = 40, align = "right" }: { size?: number; align?: "left" | "right" }) {
  const state = useAppState();
  const user = state.user;
  const serverOn = useServerSession()?.enabled === true;
  const [confirm, setConfirm] = useState(false);
  const hasOwnInvoices = hasOwnData(state);
  const hasSample = state.invoices.some((i) => i.source === "demo");
  const loadSample = () => { actions.resetDemo(); setConfirm(false); router.push("/dashboard"); };
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(false);
  const density = useDensity();
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); wrap.current?.querySelector("button")?.focus(); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  async function logOut() {
    const r = await authPost("logout");
    if (vaultEnabled()) await lockNow();
    // The server still holds the session: say so instead of looking signed out.
    if (serverOn && !r.ok) { notify({ message: "You are still signed in on the server. Check your connection and log out again.", tone: "bad" }); return; }
    router.push("/log-in");
  }

  const item = "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-muted";
  return (
    <div ref={wrap} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label="Your profile menu" onClick={() => setOpen((o) => !o)}
        className="relative grid cursor-pointer place-items-center rounded-full outline-none transition-transform active:scale-95 focus-visible:ring-2 focus-visible:ring-ring" style={{ width: size, height: size }}>
        <Avatar name={user.name} email={user.email} picture={user.picture} size={size} />
      </button>
      {open && <div aria-hidden onClick={() => setOpen(false)} className="fixed inset-x-0 top-[calc(4.25rem+env(safe-area-inset-top))] bottom-0 z-40 bg-black/40 lg:top-14" />}
      <AnimatePresence>
        {open && (
          <motion.div role="menu" aria-label="Your profile" initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.97 }} transition={{ type: "spring", stiffness: 420, damping: 30 }}
            className={`fixed top-[calc(4.75rem+env(safe-area-inset-top))] z-50 max-h-[calc(100dvh-6rem)] w-72 overflow-y-auto lg:top-[4.25rem] ${align === "left" ? "left-3 origin-top-left" : "right-3 origin-top-right lg:right-6"} rounded-xl border bg-popover p-3 text-popover-foreground shadow-xl`}>
            <div className="flex items-center gap-3 px-3 py-3">
              <Avatar name={user.name} email={user.email} picture={user.picture} size={44} />
              <div data-private className="min-w-0"><p className="truncate text-sm font-semibold">{user.name || "Your profile"}</p><p className="truncate text-xs text-muted-foreground">{user.email || "No email yet"}</p></div>
            </div>
            <div className="my-1 border-t" />
            <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); setDialog(true); }}><ImagePlus className="size-4 text-muted-foreground" aria-hidden />Change profile picture</button>
            <Link role="menuitem" href="/vendors" className={`${item} lg:hidden`} onClick={() => setOpen(false)}><Store className="size-4 text-muted-foreground" aria-hidden />Vendors</Link>
            <ThemeMenuItem className={`${item} lg:hidden`} />
            {vaultEnabled() && <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); void lockNow(); }}><LockKeyhole className="size-4 text-muted-foreground" aria-hidden />Lock Overbill now</button>}
            <Link role="menuitem" href="/settings" className={item} onClick={() => setOpen(false)}><Settings className="size-4 text-muted-foreground" aria-hidden />Settings</Link>
            <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); if (hasSample) actions.removeSample(); else if (hasOwnInvoices) setConfirm(true); else loadSample(); }}><FlaskConical className="size-4 text-muted-foreground" aria-hidden />{hasSample ? "Remove sample data" : "Load sample data"}</button>
            <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); setDensity(DENSITIES[(DENSITIES.indexOf(density) + 1) % DENSITIES.length]); }}><Rows3 className="size-4 text-muted-foreground" aria-hidden />Row spacing: {density}</button>
            <button type="button" role="menuitem" className={`${item} max-lg:hidden`} onClick={() => { setOpen(false); openShortcuts(); }}><Keyboard className="size-4 text-muted-foreground" aria-hidden />Keyboard shortcuts</button>
            <Link role="menuitem" href="/data" className={item} onClick={() => setOpen(false)}><Database className="size-4 text-muted-foreground" aria-hidden />Your data</Link>
            <div className="my-1 border-t" />
            <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); void logOut(); }}><UserRound className="size-4 text-muted-foreground" aria-hidden />{serverOn ? "Log out" : "Switch profile"}</button>
          </motion.div>
        )}
      </AnimatePresence>
      <ProfilePictureDialog open={dialog} onClose={() => setDialog(false)} />
      <Modal open={confirm} onClose={() => setConfirm(false)} title="Replace your data with sample data?">
        <p className="text-sm text-muted-foreground">This swaps your invoices, credit notes, vendors, agreed rates, review decisions and recovery cases for the fictional sample set. Your profile and settings stay. Download a backup from Your data first if you want to keep what you have.</p>
        <div className="mt-5 flex justify-end gap-2"><Button onClick={() => setConfirm(false)}>Cancel</Button><Button variant="primary" onClick={loadSample}>Load sample data</Button></div>
      </Modal>
    </div>
  );
}
