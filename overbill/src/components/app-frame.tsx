"use client";
import { AppShell } from "@/components/app-shell";
import { LockGate } from "@/components/lock-gate";
import { MirrorRestore } from "@/components/mirror-restore";
import { PrivacyGuard } from "@/components/privacy-mode";
import { ResumeGuard } from "@/components/resume-guard";
import { SecurityBootstrap } from "@/components/security-bootstrap";
import { StorageGate } from "@/components/storage-gate";

/** Everything that touches saved bills: the lock, storage checks and the app frame. */
export function AppFrame({ serverAuth, children }: { serverAuth: boolean; children: React.ReactNode }) {
  return (
    <LockGate>
      <StorageGate>
        <SecurityBootstrap />
        <PrivacyGuard />
        <AppShell serverAuth={serverAuth}>{children}</AppShell>
        <ResumeGuard />
        <MirrorRestore />
      </StorageGate>
    </LockGate>
  );
}
