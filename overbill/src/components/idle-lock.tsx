"use client";
import { useLockTimers } from "@/components/lock-gate";

export function IdleLock() {
  useLockTimers();
  return null;
}
