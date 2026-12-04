"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { PiggyBank, Plus, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import { D, formatMoney, isValidDecimal } from "@/lib/audit/money";
import { actions, useAppState } from "@/lib/data/store";
import { fmtDate, STATUS_LABEL } from "@/lib/format";
import type { Currency, RecoveryRecord, RecoveryStatus } from "@/lib/types";
import { PageHeader } from "@/components/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const STATUSES = Object.keys(STATUS_LABEL) as RecoveryStatus[];
/** Main path, in order. "dismissed" is deliberately outside the stepper. */
const STAGES = ["flagged", "disputed", "vendor_responded", "credit_issued", "recovered"] as const satisfies readonly RecoveryStatus[];
const BADGE: Record<RecoveryStatus, string> = {
  flagged: "bg-amber-100 text-amber-800", disputed: "bg-sky-100 text-sky-800", vendor_responded: "bg-indigo-100 text-indigo-800",
  credit_issued: "bg-teal-100 text-teal-800", recovered: "bg-emerald-100 text-emerald-800", dismissed: "bg-secondary text-muted-foreground",
};

/**
 * KPI definitions (own currency only; other currencies are never summed in):
 * - Potential savings: flagged + disputed + vendor responded + credit issued (not yet paid back).
 * - Disputed: disputed + vendor responded (with the vendor right now).
 * - Recovered: only cases marked Recovered.
 * - Success rate: recovered / (recovered + dismissed). Open cases and credit notes not yet paid are excluded.
 */
function kpis(records: RecoveryRecord[], currency: Currency) {
  const mine = records.filter((r) => r.currency === currency);
  const amt = (st: RecoveryStatus[]) => mine.filter((r) => st.includes(r.status)).reduce((a, r) => a.plus(D(r.amount)), D(0));
  const won = mine.filter((r) => r.status === "recovered").length;
  const resolved = won + mine.filter((r) => r.status === "dismissed").length;
  return {
    potential: amt(["flagged", "disputed", "vendor_responded", "credit_issued"]),
    disputed: amt(["disputed", "vendor_responded"]),
    recovered: amt(["recovered"]),
    rate: resolved ? Math.round((won / resolved) * 100) : null,
    won, resolved, excluded: records.length - mine.length,
  };
}

function StatusBadge({ status }: { status: RecoveryStatus }) {
  return <Badge variant="secondary" className={BADGE[status]}>{STATUS_LABEL[status]}</Badge>;
}

export function Recovery() {
  const state = useAppState();
  const cur = state.settings.currency;
  const stats = useMemo(() => kpis(state.recovery, cur), [state.recovery, cur]);
  const [filter, setFilter] = useState<"all" | RecoveryStatus>("all");
  const [adding, setAdding] = useState(false);
  const rows = state.recovery.filter((r) => filter === "all" || r.status === filter).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const count = (s: RecoveryStatus) => state.recovery.filter((r) => r.status === s).length;
  const cards = [
    ["Potential savings", formatMoney(stats.potential, cur), "Not yet paid back: flagged, disputed, responded or credit issued", ""],
    ["Disputed", formatMoney(stats.disputed, cur), "Disputed or vendor responded", ""],
    ["Recovered", formatMoney(stats.recovered, cur), "Cases marked Recovered", "text-emerald-700"],
    ["Recovery success rate", stats.rate === null ? "—" : `${stats.rate}%`, stats.resolved ? `${stats.won} recovered of ${stats.resolved} closed (recovered + dismissed)` : "No closed cases yet", ""],
  ] as const;

  return (
    <MotionConfig reducedMotion="user">
      <PageHeader title="Recovery tracker" description="Follow every flagged amount from first suspicion to money back — or to 'it was fine'." actions={<Button onClick={() => setAdding(true)}><Plus aria-hidden />Add record</Button>} />
      <section aria-label="Recovery figures" className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([k, v, h, c], i) => (
          <motion.div key={k} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05, duration: 0.25 }}>
            <Card size="sm" className="h-full">
              <CardHeader><CardDescription>{k}</CardDescription><CardTitle className={`num text-2xl ${c}`}>{v}</CardTitle></CardHeader>
              <CardContent className="text-xs text-muted-foreground">{h}</CardContent>
            </Card>
          </motion.div>
        ))}
      </section>
      {stats.excluded > 0 && <p className="mb-4 text-xs text-muted-foreground">Totals show {cur} records only; {stats.excluded} record{stats.excluded === 1 ? "" : "s"} in other currencies {stats.excluded === 1 ? "is" : "are"} listed below but not added in.</p>}

      <Tabs value={filter} onValueChange={(v) => setFilter(v as "all" | RecoveryStatus)} className="mb-4 overflow-x-auto">
        <TabsList aria-label="Filter by status">
          <TabsTrigger value="all">All ({state.recovery.length})</TabsTrigger>
          {STATUSES.map((s) => <TabsTrigger key={s} value={s}>{STATUS_LABEL[s]} ({count(s)})</TabsTrigger>)}
        </TabsList>
      </Tabs>

      {state.recovery.length === 0 ? (
        <Card><CardContent className="flex flex-col items-center gap-2 py-10 text-center"><PiggyBank className="size-8 text-muted-foreground" aria-hidden /><p className="font-medium">Nothing to recover — yet</p><p className="text-sm text-muted-foreground">When an invoice finding has money at stake, track it here from flagged to recovered.</p></CardContent></Card>
      ) : rows.length === 0 ? (
        <Card><CardContent className="flex flex-col items-center gap-2 py-10 text-center"><PiggyBank className="size-8 text-muted-foreground" aria-hidden /><p className="font-medium">No records in this status</p><p className="text-sm text-muted-foreground">Pick another status above.</p></CardContent></Card>
      ) : (
        <ul className="space-y-3">
          <AnimatePresence initial={false} mode="popLayout">
            {rows.map((r) => (
              <motion.li key={r.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: 0.2 }}>
                <RecordCard id={r.id} />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add recovery record</DialogTitle><DialogDescription>Track a charge you want money back for.</DialogDescription></DialogHeader>
          <AddForm onDone={() => setAdding(false)} />
        </DialogContent>
      </Dialog>
    </MotionConfig>
  );
}

function RecordCard({ id }: { id: string }) {
  const state = useAppState();
  const r = state.recovery.find((x) => x.id === id)!;
  const [draft, setNotes] = useState<string | null>(null);
  const notes = draft ?? r.notes;

  function setStatus(to: RecoveryStatus) {
    if (to === r.status) return;
    const from = r.status;
    actions.updateRecovery(r.id, { status: to });
    toast.success(`${r.title}: ${STATUS_LABEL[from]} → ${STATUS_LABEL[to]}`, { action: { label: "Undo", onClick: () => actions.updateRecovery(r.id, { status: from }) } });
  }
  const dismissed = r.status === "dismissed";

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2"><StatusBadge status={r.status} /></div>
        <CardTitle>{r.title}</CardTitle>
        <CardDescription>
          {r.vendorId ? <Link href={`/vendors/${r.vendorId}`} className="hover:underline">{r.vendorName}</Link> : r.vendorName}
          {r.invoiceId && <> · <Link href={`/invoices/${r.invoiceId}${r.findingId ? `?finding=${encodeURIComponent(r.findingId)}` : ""}`} className="underline underline-offset-2">View invoice</Link></>}
          {" "}· Opened {fmtDate(r.createdAt)} · Updated {fmtDate(r.updatedAt)}
        </CardDescription>
        <div className="num col-start-2 row-span-2 row-start-1 self-start justify-self-end text-xl font-semibold">{formatMoney(r.amount, r.currency)}</div>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <ToggleGroup variant="outline" spacing={1} value={dismissed ? [] : [r.status]} onValueChange={(v) => v[0] && setStatus(v[0] as RecoveryStatus)} aria-label={`Stage for ${r.title}`} className="flex-1 flex-wrap">
            {STAGES.map((st) => <ToggleGroupItem key={st} value={st} disabled={dismissed} aria-label={`${STATUS_LABEL[st]}. Set stage`}>{STATUS_LABEL[st]}</ToggleGroupItem>)}
          </ToggleGroup>
          {dismissed
            ? <Button variant="outline" size="sm" onClick={() => setStatus("flagged")}><RotateCcw aria-hidden />Reopen</Button>
            : <Button variant="outline" size="sm" onClick={() => setStatus("dismissed")}><X aria-hidden />Dismiss</Button>}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`notes-${r.id}`}>Notes</Label>
          <Textarea id={`notes-${r.id}`} rows={2} value={notes} placeholder="Who you contacted, what they said…" onChange={(e) => setNotes(e.target.value)}
            onBlur={() => { if (draft !== null && draft !== r.notes) { actions.updateRecovery(r.id, { notes: draft }); toast.success("Notes saved"); } setNotes(null); }} />
        </div>
      </CardContent>
    </Card>
  );
}

function AddForm({ onDone }: { onDone: () => void }) {
  const state = useAppState();
  const [v, setV] = useState({ vendorId: state.vendors[0]?.id ?? "", title: "", amount: "", notes: "" });
  const [err, setErr] = useState("");
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const vendor = state.vendors.find((x) => x.id === v.vendorId);
    if (!vendor || !v.title.trim() || !isValidDecimal(v.amount) || D(v.amount).lte(0)) { setErr("Choose a vendor, add a short title and enter a positive amount."); return; }
    actions.addRecovery({ vendorId: vendor.id, vendorName: vendor.name, title: v.title.trim(), amount: D(v.amount).toFixed(2), currency: state.settings.currency, notes: v.notes });
    toast.success("Record added as Flagged");
    onDone();
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid gap-1.5"><Label htmlFor="add-vendor">Vendor</Label>
        <Select value={v.vendorId} onValueChange={(x) => setV({ ...v, vendorId: x ?? "" })}>
          <SelectTrigger id="add-vendor" className="w-full"><SelectValue placeholder="Choose a vendor">{state.vendors.find((x) => x.id === v.vendorId)?.name}</SelectValue></SelectTrigger>
          <SelectContent>{state.vendors.map((x) => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="grid gap-1.5"><Label htmlFor="add-title">What happened</Label><Input id="add-title" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="e.g. Charged after cancellation" /></div>
      <div className="grid gap-1.5"><Label htmlFor="add-amount">Amount ({state.settings.currency})</Label><Input id="add-amount" inputMode="decimal" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} /></div>
      <div className="grid gap-1.5"><Label htmlFor="add-notes">Notes</Label><Textarea id="add-notes" rows={3} value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></div>
      {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
      <DialogFooter><Button type="button" variant="outline" onClick={onDone}>Cancel</Button><Button type="submit">Add record</Button></DialogFooter>
    </form>
  );
}
