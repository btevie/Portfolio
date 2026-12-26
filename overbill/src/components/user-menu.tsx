"use client";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ImagePlus, LogOut, Settings, Store, LockKeyhole } from "lucide-react";
import { lockNow } from "@/components/lock-gate";
import { setSignedOut } from "@/lib/data/signed-out";
import { actions } from "@/lib/data/store";
import { notify } from "@/lib/toast";
import { vaultEnabled } from "@/lib/data/vault-session";
import { Avatar } from "@/components/avatar";
import { ProfilePictureDialog } from "@/components/profile-picture-dialog";
import { useAppState } from "@/lib/data/store";
import { authPost, useServerSession } from "@/lib/server-auth";

/** Profile picture button at the top right. Opens a small menu: change picture, settings, log out. Everything else lives in Settings. */
export function UserMenu({ size = 40, align = "right" }: { size?: number; align?: "left" | "right" }) {
  const state = useAppState();
  const user = state.user;
  const serverOn = useServerSession()?.enabled === true;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState(false);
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
    actions.dropSample(); // sample bills never outlast a log out; the person's own stay
    // A server session only ends if the server says so: never show "logged out" while it is still signed in.
    if (serverOn) { const r = await authPost("logout"); if (!r.ok) { notify({ message: r.error ?? "Could not log out. Try again.", tone: "bad" }); return; } }
    if (vaultEnabled() && !(await lockNow())) { notify({ message: serverOn ? "You are logged out of your account, but your latest changes could not be saved on this device. Keep this tab open and try again." : "Your latest changes could not be saved, so you are still logged in.", tone: "bad" }); return; }
    if (!serverOn) setSignedOut(true);
    if (!serverOn && !vaultEnabled()) notify({ message: "Logged out. Your bills stay in this browser and are not locked. To protect them, turn on the lock in Settings." });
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
            {vaultEnabled() && <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); void lockNow(); }}><LockKeyhole className="size-4 text-muted-foreground" aria-hidden />Lock Overbill now</button>}
            <Link role="menuitem" href="/settings" className={item} onClick={() => setOpen(false)}><Settings className="size-4 text-muted-foreground" aria-hidden />Settings</Link>
            <div className="my-1 border-t" />
            <button type="button" role="menuitem" className={item} onClick={() => { setOpen(false); void logOut(); }}><LogOut className="size-4 text-muted-foreground" aria-hidden />Log out</button>
          </motion.div>
        )}
      </AnimatePresence>
      <ProfilePictureDialog open={dialog} onClose={() => setDialog(false)} />
    </div>
  );
}
