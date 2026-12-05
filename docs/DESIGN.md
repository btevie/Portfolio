# Overbill — Design direction

## Current: "Marigold" (mobile-first)
Supersedes Ledger and the earlier teal, Swiss and pine/ember directions.

- **Light by default.** Dark only when the person picks it.
- **One bold surface:** the Home hero. Marigold while something may be overcharged, mint when nothing is flagged. Nothing else gets a large colour fill.
- **Home order:** greeting, hero figure with two actions, received and past due, shortcuts, what to do next, spending chart, reminders, tools.
- **Surfaces:** off-white canvas, borderless white panels, rows divided by hairlines. Pill buttons; 20px panels; 28px hero.
- **Colour has one job each:** green = action and money received; marigold/amber = possible overcharge, not confirmed; red = overdue or confirmed error. Never colour alone (flagged chart bars are also hatched).
- **Vendors:** initials on one neutral circle (`VendorMark`). No per-vendor colours.
- **Type:** Onest for text, Bricolage Grotesque for headings and money, tabular numerals.
- **Motion:** no entrance fades. Motion answers an action (tab pills, chart bars) plus one count-up on money.
- **Language:** engine output is a *possible overcharge*; only the user can promote it to a *confirmed error*. "Nothing flagged" never means "safe".
- **Accessibility:** native elements, visible focus, visible form labels, reduced motion respected, 44px touch targets.
- **Sources:** chart tabs adapted from 21st.dev "Bar Chart Interactive" (paceui); attention rows from "Transaction List" (hari). UX rules from UI UX Pro Max.

## Previous (superseded): Minimalism & Swiss
Inter-only, slate neutrals, navy primary, 8px radius, no gradients.
