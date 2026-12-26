import type { Metadata } from "next";
import { publicPage } from "@/lib/seo";
import Link from "next/link";
import { PageShell, Section } from "@/components/site/page-shell";
import { PricingSection } from "@/components/ui/pricing";
import { PLANS } from "@/components/pricing-plans";

export const metadata: Metadata = { ...publicPage("/pricing"), title: "Pricing" };

export default function Pricing() {
  return (
    <PageShell wide title="Pricing" intro="Finding overcharges is free. Premium is one payment, and Overbill takes no percentage of what you get back. No account needed.">
      <PricingSection plans={PLANS} />
      <Section title="Good to know">
        <ul>
          <li>A Premium key is for you, so please don’t share it. It is checked on your device. When you make a dispute pack, the key and the pack’s details are sent to our server, which builds the file and does not save them.</li>
          <li>Overbill never sends anything for you, and its messages are information, not legal advice.</li>
          <li>Already have a key? Paste it in <Link href="/settings?tab=plan" className="font-semibold text-primary hover:underline">Settings, Plan</Link>.</li>
          <li>We don’t track who uses a key.</li>
          <li>The price is in euros, and nothing is added to it. You can ask for a full refund within 14 days of your first purchase. See the <Link href="/terms" className="font-semibold text-primary hover:underline">Terms</Link>.</li>
        </ul>
      </Section>
    </PageShell>
  );
}
