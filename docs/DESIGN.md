# Overbill — Design direction

## Current: "Marigold" (mobile-first)
Supersedes Ledger and the earlier teal, Swiss and pine/ember directions.

- **Light by default.** Dark only when the person picks it.
- **One bold surface:** the Home hero. Marigold while something may be overcharged, mint when nothing is flagged. Nothing else gets a large colour fill.
- **Home order:** greeting, hero figure with two actions, received and past due, shortcuts, what to do next, spending chart, reminders, tools, Spending outlook. On a laptop the page is paired rows that start and end level (hero beside spending chart and direct-debit watch; "What to do next" beside the open forecast), then full-width reminders and a row of equal dropdowns for recovery funnel, price changes and money at stake; on a phone the page is kept short (three next actions, one line each, a low chart), with direct-debit watch and the whole outlook as dropdowns at the end.
- **Surfaces:** off-white canvas, borderless white panels, rows divided by hairlines. Pill buttons; 20px panels; 28px hero.
- **Colour has one job each:** green = action and money received; marigold/amber = possible overcharge, not confirmed; red = overdue or confirmed error. Never colour alone (flagged chart bars are also hatched).
- **Settings:** grouped list rows (round icon, name, one line, chevron). On a phone the list is its own screen and Back returns to it; on a laptop it sits beside the open section.
- **Disputes:** three-number box (disputes, resolved, pending), money received and potential savings, history with All / Pending / Resolved, rows with a status badge on the vendor mark, and a full-width "Make a dispute" button. On a laptop the figures sit side by side and the history below is paged (5, 10 or all), one compact line per case.
- **Invoices:** a centred possible-overcharge figure with status pills and one review button, two vendors to look at, then rows with a coloured status square.
- **Vendors:** initials on one neutral circle (`VendorMark`). No per-vendor colours.
- **Type:** Onest for text, Bricolage Grotesque for headings and money, tabular numerals.
- **Motion:** no entrance fades. Motion answers an action (tab pills, chart bars) plus one count-up on money.
- **Language:** engine output is a *possible overcharge*; only the user can promote it to a *confirmed error*. "Nothing flagged" never means "safe".
- **Accessibility:** native elements, visible focus, visible form labels, reduced motion respected, 44px touch targets.
- **Sources:** chart tabs adapted from 21st.dev "Bar Chart Interactive" (paceui); attention rows from "Transaction List" (hari). UX rules from UI UX Pro Max.

## Data + Quiet + Character (sticker-book)
One system, three jobs. `src/app/globals.css` holds the tokens; this section holds the rules; `src/lib/design-tokens.test.ts` guards them.

- **Data.** Every figure (money, counts, dates, percents) uses the single `.num` rule (tabular numerals). A figure never stands alone: pair it with one plain sentence saying what it means ("possible overcharge, not confirmed", "Step 2 of 4"). Money comes from the exact-cent formatters only.
- **Quiet.** One hairline per box, one elevation scale, no heavy drops, no extra fills. Colour only through the tokens (`ok`, `warn`, `bad`, `primary`, `muted`); no raw palette classes (`sky-600`, `emerald-500`) in app components. Info and neutral notes use `primary/10` or `muted`.
- **Character.** The owl appears at a real moment, never as wallpaper: scanning (`scan`), a catch or a warning (`alert`), money back or a case closed (`win`), an empty screen, a progress cheer. One owl per moment, 20 to 88 px, always `aria-hidden`; the words carry the meaning. Sticker feel comes from pills and soft edges, not extra decoration.
- **Copy.** Plain English, no jargon, no blame. Engine output is "possible overcharge"; only the user promotes it to "confirmed error". "Nothing flagged" never means "safe". Failures say what happened and offer one next step.

## Previous (superseded): Minimalism & Swiss
Inter-only, slate neutrals, navy primary, 8px radius, no gradients.
