"use client";
import { useAudited } from "@/lib/data/hooks";

import { downloadBlob } from "@/lib/download";
import { useMemo, useState } from "react";
import { BadgeCheck, Download, Share2 } from "lucide-react";
import { useAppState } from "@/lib/data/store";
import { recoveryStats, stakeSplit } from "@/lib/data/selectors";
import { savingsHeadline } from "@/lib/savings-card";
import { Button } from "@/components/ui";

/** A shareable "savings receipt": amounts and counts only, no vendor, invoice or personal details. */
export function SavingsCard() {
  const state = useAppState();
  const cur = state.settings.currency;
  // Scripted demo cases are not the person's money: leave them out so a card is never shared with example figures.
  const mine = useMemo(() => state.recovery.filter((r) => r.source !== "demo"), [state.recovery]);
  const stats = useMemo(() => recoveryStats(mine, cur, state), [mine, cur, state]);
  const real = state.invoices.filter((i) => i.source === "upload" && !i.isCredit);
  // Cases already include what is disputed; add only the flagged money that has no case, so nothing is counted twice.
  const { audits } = useAudited();
  const noCase = useMemo(() => stakeSplit({ ...state, invoices: state.invoices.filter((i) => i.source === "upload") }, audits).find((t) => t.currency === cur)?.noCase ?? 0, [state, audits, cur]);
  const card = savingsHeadline({ currency: cur, recovered: stats.recovered.toFixed(2), flagged: stats.potential.plus(noCase).toFixed(2), billsChecked: real.length, casesRecovered: mine.filter((r) => r.status === "recovered" && r.currency === cur).length });
  const [msg, setMsg] = useState("");
  if (card.empty) return null;
  const text = `${card.headline}. ${card.sub}`;

  function png() {
    const c = document.createElement("canvas"); c.width = 1080; c.height = 1080;
    const x = c.getContext("2d")!;
    x.fillStyle = "#0f172a"; x.fillRect(0, 0, 1080, 1080);
    x.fillStyle = "#22c55e"; x.fillRect(80, 120, 120, 10);
    x.fillStyle = "#f8fafc"; x.font = "bold 72px system-ui, sans-serif";
    wrap(x, card.headline, 80, 280, 920, 90);
    x.fillStyle = "#94a3b8"; x.font = "40px system-ui, sans-serif";
    wrap(x, card.sub, 80, 700, 920, 56);
    x.fillStyle = "#22c55e"; x.font = "bold 44px system-ui, sans-serif"; x.fillText("Overbill", 80, 980);
    c.toBlob((b) => { if (!b) return; downloadBlob(b, "overbill-savings.png"); });
  }
  async function share() {
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); setMsg("Copied to clipboard."); }
    } catch { /* cancelled */ }
  }

  return (
    <section aria-label="Savings card" className="mb-4 rounded-xl bg-card p-4">
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-ok-bg text-ok"><BadgeCheck className="size-5" /></span>
        <div className="min-w-0">
          <p className="text-[0.9375rem] font-semibold leading-snug" data-testid="savings-headline">{card.headline}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{card.sub}</p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:flex">
        <Button onClick={png} className="min-h-11"><Download className="size-4" aria-hidden />Save image</Button>
        <Button onClick={() => void share()} className="min-h-11"><Share2 className="size-4" aria-hidden />Share</Button>
      </div>
      <p role="status" className="mt-2 text-xs text-muted-foreground">{msg || "No vendor names or personal details are included."}</p>
    </section>
  );
}

function wrap(x: CanvasRenderingContext2D, text: string, left: number, top: number, width: number, lineHeight: number) {
  let line = "", y = top;
  for (const w of text.split(" ")) {
    const t = line ? `${line} ${w}` : w;
    if (x.measureText(t).width > width && line) { x.fillText(line, left, y); line = w; y += lineHeight; } else line = t;
  }
  if (line) x.fillText(line, left, y);
}
