/**
 * Every screen a person can go to, once: its address, its one name, and the extra words that find it.
 * The sidebar, bottom bar, phone menu, command palette, "g" keys and "?" list are all built from this, so they cannot drift apart.
 */
export type Route = { id: string; href: string; label: string; keywords?: string; /** Second key after "g". */ go?: string };

export const ROUTES: readonly Route[] = [
  { id: "check", href: "/invoices/new", label: "Check a bill", keywords: "upload paste new invoice add" },
  { id: "home", href: "/dashboard", label: "Home", keywords: "dashboard", go: "h" },
  { id: "bills", href: "/invoices", label: "Bills", keywords: "invoices", go: "b" },
  { id: "todo", href: "/todo", label: "To do", keywords: "queue actions next", go: "t" },
  { id: "vendors", href: "/vendors", label: "Vendors", keywords: "suppliers trends prices", go: "v" },
  { id: "disputes", href: "/disputes", label: "Disputes", keywords: "cases refunds", go: "d" },
  { id: "pay", href: "/pay-run", label: "Bills to pay", keywords: "pay run payment" },
  { id: "subscriptions", href: "/subscriptions", label: "Subscriptions", keywords: "recurring cancel" },
  { id: "outlook", href: "/outlook", label: "Outlook", keywords: "forecast spending price changes", go: "o" },
  { id: "triage", href: "/triage", label: "One at a time", keywords: "review queue prioritise triage" },
  { id: "findings", href: "/findings", label: "All findings", keywords: "ranked list bulk queue", go: "q" },
  { id: "reconcile", href: "/reconcile", label: "Reconcile and guard", keywords: "quotes statements" },
  { id: "payments", href: "/payments", label: "Bank statement check", keywords: "paid twice payments" },
  { id: "close", href: "/close", label: "Month-end close" },
  { id: "forensics", href: "/forensics", label: "Forensic review", keywords: "contract limits payment signals dossier" },
  { id: "books", href: "/books", label: "Books and controls", keywords: "retainers exports workspaces change log" },
  { id: "medical", href: "/medical-audit", label: "Medical audit", keywords: "eob insurance health" },
  { id: "settings", href: "/settings", label: "Settings", keywords: "preferences password lock", go: "s" },
  { id: "help", href: "/help", label: "Help", keywords: "questions support" },
];

/** Screens listed only when "Business tools" is on in Settings. */
export const BUSINESS_ROUTES: ReadonlySet<string> = new Set(["reconcile", "payments", "close", "forensics", "books"]);

export function route(id: string): Route {
  const found = ROUTES.find((r) => r.id === id);
  if (!found) throw new Error(`Unknown screen: ${id}`);
  return found;
}

/** True on the screen itself and anything under it ("/invoices/abc"), never on a lookalike address. */
export const onScreen = (path: string, href: string) => path === href || path.startsWith(href + "/");

/** The main menu. `also` lists the screens that keep this entry highlighted. */
export const SIDEBAR = [
  { id: "home", also: ["/pay-run", "/close", "/books", "/forensics"] },
  { id: "bills", also: ["/vendors", "/subscriptions", "/payments", "/medical-audit"] },
  { id: "todo", also: ["/triage", "/findings"] },
  { id: "outlook", also: [] },
  { id: "disputes", also: ["/reconcile"] },
  { id: "settings", also: [] },
] as const;

export const PHONE_MENU = [["home", "bills", "check", "todo"], ["vendors", "subscriptions", "pay", "outlook", "disputes"], ["settings", "help"]] as const;
