import type { Metadata } from "next";
import Link from "next/link";
import { PageShell, Section } from "@/components/site/page-shell";
import { OPERATOR, operatorComplete } from "@/lib/operator";

export const metadata: Metadata = { robots: { index: false, follow: false }, title: "Buy a key" };

/** Paid by hand: the buyer pays by PayPal or bank transfer, sends the receipt, and gets a key by email. Off until the seller is named and the settings are filled in. */
export default function Buy() {
  const paypal = process.env.NEXT_PUBLIC_PAYPAL_ME, bank = process.env.NEXT_PUBLIC_BANK_DETAILS, email = process.env.NEXT_PUBLIC_SELLER_EMAIL;
  if (!operatorComplete() || !email || !(paypal || bank)) return <PageShell title="Buy a key" intro="Keys are not on sale yet."><Section title="In the meantime"><p>Finding overcharges is free.</p></Section></PageShell>;
  return (
    <PageShell title="Buy Premium: €29" intro="You pay €29 once, and the key is yours to keep. Nothing is added to that price.">
      <Section title="1. Pay">
        {paypal && <p><a href={`https://paypal.me/${encodeURIComponent(paypal)}/29EUR`} rel="noopener noreferrer" className="inline-flex h-11 items-center rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground">Pay €29 with PayPal</a></p>}
        {bank && <p>{paypal ? "Or send" : "Send"} a bank transfer of €29 to <strong>{bank}</strong>. Any bank fees are yours to pay. Put your name in the reference.</p>}
      </Section>
      <Section title="2. Send the receipt">
        <p>Email it to <a href={`mailto:${email}?subject=${encodeURIComponent("Overbill Premium key")}`} className="font-semibold text-primary underline">{email}</a> from the address where you want the key.</p>
      </Section>
      <Section title="3. Get your key">
        <p>We check that the money has arrived and email your key, usually within a day. If you have no key after 3 working days, we refund you.</p>
        <p>Paste it in <Link href="/settings?tab=plan" className="font-semibold text-primary underline">Settings, Plan</Link>. You can ask for a full refund within 14 days of your purchase, at {email}.</p>
        <p>Buying means you accept the <Link href="/terms" className="font-semibold text-primary underline">Terms</Link> and have read the <Link href="/privacy" className="font-semibold text-primary underline">Privacy notice</Link>.</p>
      </Section>
      <Section title="Who you are buying from">
        <p>{OPERATOR.legalName}, trading as Overbill. Registration number {OPERATOR.registrationNumber}. {OPERATOR.registeredAddress}.</p>
      </Section>
    </PageShell>
  );
}
