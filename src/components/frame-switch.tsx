"use client";
import { MotionConfig } from "framer-motion";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { useCalm } from "@/lib/prefs";
import { installEgressFirewall } from "@/lib/security-firewall";

const AppFrame = dynamic(() => import("./app-frame").then((m) => m.AppFrame));
const IdleLock = dynamic(() => import("./idle-lock").then((m) => m.IdleLock), { ssr: false });
// Bills can only be unlocked once the app has been on screen, so only then do the word-only pages need the lock timer.
let appSeen = false;
// Every page, words-only ones included: installed before anything makes a request.
if (typeof window !== "undefined") installEgressFirewall();
/** Pages with words only, which never show a saved bill: they skip the app and its download. */
const WORDS_ONLY = new Set(["/", "/how-it-works", "/methodology", "/privacy", "/terms", "/help", "/pricing"]);

export function FrameSwitch({ serverAuth, children }: { serverAuth: boolean; children: React.ReactNode }) {
  const path = usePathname();
  const calm = useCalm();
  const plain = WORDS_ONLY.has(path);
  useEffect(() => { if (plain) document.documentElement.dataset.hydrated = "1"; else appSeen = true; }, [plain]);
  if (plain) return <MotionConfig reducedMotion={calm ? "always" : "user"}>{appSeen && <IdleLock />}{children}</MotionConfig>;
  return <AppFrame serverAuth={serverAuth}>{children}</AppFrame>;
}
