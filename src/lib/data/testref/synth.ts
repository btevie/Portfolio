import { createSeedState } from "../seed";
import type { Invoice } from "../../types";

const WORDS = ["hosting", "support", "license", "storage", "bandwidth", "consulting", "backup", "monitoring"];
export function synth(n: number, vendors = 40): Invoice[] {
  const base = createSeedState().invoices[0];
  let s = 12345; const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  return Array.from({ length: n }, (_, i) => {
    const v = Math.floor(rnd() * vendors), day = Math.floor(rnd() * 400);
    const total = (100 + Math.floor(rnd() * 5) * 50).toFixed(2); // few distinct totals: forces collisions
    const d = new Date(Date.UTC(2025, 0, 1 + day)).toISOString().slice(0, 10);
    const desc = `${WORDS[Math.floor(rnd() * 8)]} ${WORDS[Math.floor(rnd() * 8)]} plan`;
    return { ...base, id: `s${i}`, vendorId: `v${v}`, vendorName: `Vendor ${v}`, number: `N-${Math.floor(rnd() * 3000)}`, date: d, dueDate: d, currency: "EUR", total, subtotal: total, fees: "0.00", taxAmount: "0.00", discounts: "0.00", createdAt: i,
      lineItems: [{ id: `l${i}`, description: desc, quantity: "1", unitPrice: total, total, kind: "item" as const }] };
  });
}

