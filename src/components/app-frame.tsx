"use client";
import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { DevSupport } from "@/components/dev-support";
import { LockGate } from "@/components/lock-gate";
import { MirrorRestore } from "@/components/mirror-restore";
import { PrivacyGuard } from "@/components/privacy-mode";
import { PwaRegister } from "@/components/pwa-register";
import { ResumeGuard } from "@/components/resume-guard";
import { SecurityBootstrap } from "@/components/security-bootstrap";
import { StorageGate } from "@/components/storage-gate";

/** Everything that needs the person's saved data: lock, storage, navigation and the background guards. */
export default function AppFrame({ children }: { children: ReactNode }) {
  return (
    <LockGate>
      <StorageGate>
        <DevSupport />
        <SecurityBootstrap />
        <PrivacyGuard />
        <AppShell>{children}</AppShell>
        <PwaRegister />
        <ResumeGuard />
        <MirrorRestore />
      </StorageGate>
    </LockGate>
  );
}
