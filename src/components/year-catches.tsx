"use client";
import { formatMoney } from "@/lib/audit/money";
import { useAudited } from "@/lib/data/hooks";
import { today } from "@/lib/data/selectors";
import { yearCatches } from "@/lib/vendor-memory";

export function YearCatches() {
  const { state, audits } = useAudited();
  const year = today().slice(0, 4);
  const y = yearCatches(state, audits, year);
  if (!y.problems && !y.back.length) return null;
  return (
    <p className="rounded-xl bg-muted px-4 py-3 text-sm" data-testid="year-catches">
      <strong>{year}:</strong> {y.problems} possible problem{y.problems === 1 ? "" : "s"} found on {y.bills} bill{y.bills === 1 ? "" : "s"}
      {y.back.length > 0 && <>, <strong className="num text-ok">{y.back.map((m) => formatMoney(m.amount, m.currency)).join(" and ")}</strong> recorded as back</>}.
    </p>
  );
}
