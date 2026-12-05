"use client";
import { useState } from "react";
import { formatMoney } from "@/lib/audit/money";
import { actions, useAppState } from "@/lib/data/store";
import { MAX_USAGE, parseUsageLog, threeWayMatch } from "@/lib/domain/three-way";
import type { Invoice } from "@/lib/types";
import { Button, Disclosure, fieldClass } from "@/components/ui";

export function ThreeWayPanel({ inv }: { inv: Invoice }) {
  const state = useAppState();
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");
  const vendor = state.vendors.find((v) => v.id === inv.vendorId);
  if (!vendor) return null;
  const usage = vendor.contract?.usage ?? [];
  const rows = threeWayMatch(inv, state.contractRates, usage);
  const m = (cents: number) => formatMoney((cents / 100).toFixed(2), inv.currency);
  const save = (next: typeof usage) => actions.updateVendor(vendor.id, { contract: { ...vendor.contract, usage: next.length ? next : undefined } });

  function add() {
    const p = parseUsageLog(text);
    if (p.error) return setMessage(p.error);
    const key = (u: { month: string; match: string }) => `${u.month}|${u.match.toLowerCase()}`;
    const fresh = new Map(p.records.map((u) => [key(u), u]));
    const next = [...usage.filter((u) => !fresh.has(key(u))), ...fresh.values()];
    if (next.length > MAX_USAGE) return setMessage(`Keep the log under ${MAX_USAGE} rows.`);
    save(next); setText(""); setMessage(`${fresh.size} row${fresh.size === 1 ? "" : "s"} saved.`);
  }

  return (
    <Disclosure className="mb-4" title="Contract, bill and usage match" subtitle={usage.length ? `${usage.length} usage row${usage.length === 1 ? "" : "s"} for ${vendor.name}` : "Add a usage or delivery log to catch unused seats"}>
      <div className="space-y-3 text-sm tabular-nums">
        {rows.length > 0 && <div className="overflow-x-auto"><table className="w-full min-w-80 text-left text-xs">
          <thead><tr><th className="py-1 font-medium">Item</th><th className="text-right font-medium">Billed / used</th><th className="text-right font-medium">Price / agreed</th><th className="text-right font-medium">Over</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.match} className="border-t border-line"><td className="py-1 pr-2 break-words">{r.match}</td><td className="text-right">{r.billedQty} / {r.usedQty ?? "no log"}</td><td className="text-right">{r.billedUnit} / {r.contractUnit ?? "none"}</td><td className="text-right">{[r.phantomCents ? `unused ${m(r.phantomCents)}` : "", r.escalationCents ? `rate ${m(r.escalationCents)}` : ""].filter(Boolean).join(", ") || "—"}</td></tr>)}</tbody>
        </table></div>}
        <label className="block text-xs text-muted-foreground">Usage log rows: month, item, quantity<textarea className={`${fieldClass} h-24 py-2 font-mono`} value={text} maxLength={20_000} placeholder={`${inv.date.slice(0, 7)}, Seats, 12`} onChange={(e) => setText(e.target.value)} /></label>
        <div className="flex flex-wrap gap-2"><Button onClick={add} disabled={!text.trim()}>Save usage rows</Button>{usage.length > 0 && <Button onClick={() => { save([]); setMessage("Usage log removed."); }}>Remove log</Button>}</div>
        {message && <p role="status" className="text-xs">{message}</p>}
        <p className="text-xs text-muted-foreground">The item must appear in the bill line. Agreed rates come from the vendor page. Saved on this device.</p>
      </div>
    </Disclosure>
  );
}
