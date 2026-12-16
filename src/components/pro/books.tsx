"use client";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { useAppState } from "@/lib/data/store";
import { PageHeader } from "@/components/ui";
import { ActivityLog } from "./activity-log";
import { AccountingExport } from "./accounting-export";
import { ExpectedBillsPanel } from "./expected-bills";
import { RetainersPanel } from "./retainers";
import { WorkspacesPanel } from "./workspaces-panel";
import { CsvTemplatesPanel } from "./csv-templates-panel";
import { today } from "@/lib/data/selectors";

/** Panels that read this browser's storage while rendering must not render on the server, or the page would not match what the browser draws. */
const noop = () => () => {};
function ClientOnly({ children }: { children: ReactNode }) { return useSyncExternalStore(noop, () => true, () => false) ? <>{children}</> : null; }

/** Books and controls: the accountant-side tools in one place. Everything runs and is saved on this device. */
export function Books() {
  const state = useAppState();
  const [period, setPeriod] = useState(() => today().slice(0, 7));
  const hasBills = useMemo(() => state.invoices.some((i) => i.source !== "demo"), [state.invoices]);
  return (
    <div className="space-y-6">
      <PageHeader title="Books and controls" description="Retainers, expected bills, the change log, accounting exports, separate workspaces and saved CSV layouts. All kept in this browser." />
      <ClientOnly><WorkspacesPanel /></ClientOnly>
      <ExpectedBillsPanel period={period} onPeriod={setPeriod} />
      <RetainersPanel />
      <AccountingExport period={period} hasBills={hasBills} />
      <ClientOnly><CsvTemplatesPanel /></ClientOnly>
      <ActivityLog />
      <p className="text-xs text-muted-foreground">Month-end sign-off lives on <Link href="/close" className="text-primary hover:underline">the close page</Link>. Contract limits, payment-rail signals, cross-workspace checks and the clawback dossier are on <Link href="/forensics" className="text-primary hover:underline">Forensic review</Link>.</p>
    </div>
  );
}
