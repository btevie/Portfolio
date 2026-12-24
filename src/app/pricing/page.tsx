import type { Metadata } from "next";
import { publicPage } from "@/lib/seo";
import Link from "next/link";
import { keepAnchor, TYPICAL_CONTINGENCY_LABEL } from "@/lib/anchors";
import { formatMoney } from "@/lib/audit/money";
import { PageShell, Section } from "@/components/site/page-shell";

export const metadata: Metadata = { ...publicPage("/pricing"), title: "Pricing" };

const CHECKOUT = process.env.NEXT_PUBLIC_CHECKOUT_URL;
const Buy = ({ plan }: { plan: string }) => CHECKOUT
  ? <a href={`${CHECKOUT}?plan=${plan}`} className="inline-flex h-11 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground">Buy {plan}</a>
  : <span className="text-sm text-muted-foreground">Not on sale yet.</span>;

const EXAMPLE = "100.00";
const EX = keepAnchor(EXAMPLE);

export default function Pricing() {
  return (
    <PageShell title="Pricing" intro="Finding overcharges is free. Pro is one payment, Practice is yearly, and neither takes a percentage of what you get back. No account needed.">
      <Section title="Free">
        <ul>
          <li>Read bills on your device (PDF, photo, CSV, pasted text)</li>
          <li>Every check: arithmetic, BTW, duplicates, price creep, forensic flags</li>
          <li>See what looks wrong and by how much</li>
          <li>Copy your dispute note</li>
          <li>Back up and export your findings, with a tamper check</li>
        </ul>
      </Section>
      <Section title="What you keep">
        <p>Overbill takes 0% of what you get back. A recovery firm that works on contingency typically keeps around {TYPICAL_CONTINGENCY_LABEL}. Example: on a €{EXAMPLE} refund, you keep {formatMoney(EX.keep.toFixed(2), "EUR")} with Overbill, and about {formatMoney(EX.keepWithFirm.toFixed(2), "EUR")} with a typical firm. The Pro key is a one-time €29 either way.</p>
      </Section>
      <Section title="Pro: €29, once">
        <ul>
          <li>Open or share the dispute message straight from the app, with follow-up reminders</li>
          <li>Printable dispute pack with the evidence</li>
          <li>Track what you asked back in Recovery, including from bank statement matches</li>
        </ul>
        <p>Pay once and keep it. The key is for you, so please don’t share it. It is checked on your device. When you make a dispute pack, the key and the pack’s details are sent to our server, which builds the file and does not save them.</p>
        <Buy plan="Pro" />
      </Section>
      <Section title="Practice: €299 a year">
        <p>For bookkeepers and administration offices. Everything in Pro for the whole office. Renews each year; cancel before renewal to stop it.</p>
        <Buy plan="Practice" />
      </Section>
      <Section title="Good to know">
        <ul>
          <li>Overbill never sends anything for you, and its messages are information, not legal advice.</li>
          <li>Already have a key? Paste it in <Link href="/settings?tab=plan" className="font-semibold text-primary hover:underline">Settings, Plan</Link>.</li>
          <li>We don’t track who uses a key, because that would mean watching you.</li>
          <li>Prices are in euros, before VAT or other taxes. You can ask for a full refund within 14 days of your first purchase. See the <Link href="/terms" className="font-semibold text-primary hover:underline">Terms</Link>.</li>
        </ul>
      </Section>
    </PageShell>
  );
}
