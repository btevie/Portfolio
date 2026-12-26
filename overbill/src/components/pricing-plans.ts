import type { PricingPlan } from "@/components/ui/pricing";

const CHECKOUT = process.env.NEXT_PUBLIC_CHECKOUT_URL;

/** The two plans, shown on the home page and on Pricing so they can never say different things. */
export const PLANS: PricingPlan[] = [
  {
    name: "Free", price: "€0", period: "always", description: "Find what looks wrong on your own bills.", buttonText: "Start free", href: "/dashboard",
    features: ["Read bills on your device", "Every check, including VAT and duplicates", "See what looks wrong and by how much", "Copy the dispute note and set reminders", "Back up and export your data"],
  },
  {
    name: "Premium", price: "€29", period: "once", description: "Pay once and keep it.", badge: "Most popular", note: "No subscription. 14-day money back.", buttonText: "Buy Premium", href: CHECKOUT ? `${CHECKOUT}${CHECKOUT.includes("?") ? "&" : "?"}plan=pro` : undefined, isPopular: true,
    features: ["Dispute pack, and send or share from the app", "Part payments and line-by-line decisions", "Forensic analysis and expert settings", "Month-end close, books, statements and quotes", "Bank match tracking, outlook and evidence summary"],
  },
];
