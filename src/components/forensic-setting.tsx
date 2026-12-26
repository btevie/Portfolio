"use client";
import Link from "next/link";
import { Toggle } from "@/components/ui";
import { useCan } from "@/lib/license-store";
import { setForensic, useForensic } from "@/lib/prefs";

/** The one switch for forensic analysis. It sits on each bill and in Settings, and both move together. */
export function ForensicToggle({ onOn, review }: { onOn?: () => void; review?: boolean }) {
  const on = useForensic(), can = useCan("forensics");
  return (
    <div className="px-4">
      <Toggle id="forensic-analysis" label={can ? "Forensic analysis" : "Forensic analysis (Premium)"} checked={on} onChange={(next) => { setForensic(next); if (next) onOn?.(); }} />
      {review && on && <p className="pb-3 text-sm"><Link href="/forensics" className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">Open the forensic review of all bills</Link></p>}
    </div>
  );
}
