## Goal

Refactor the right-hand `CartPanel` so the cashier never has to scroll to see payment method, cash received, total, change, or the Complete Sale button. Only the cart line items scroll.

## Current problem

The panel today has 3 zones:

```text
┌─────────────────────────┐
│ Header (cart + actions) │  fixed
├─────────────────────────┤
│ Cart items              │  scroll
│ ───────────────────     │
│ Discount                │  scroll  ← also moves
│ Subtotal/Discount       │  scroll
│ Split list              │  scroll
│ Payment method tiles    │  scroll  ← cashier must scroll to switch
│ Cash received + keypad  │  scroll  ← biggest pain
│ Tender chips            │  scroll
│ Total / received / change│ scroll
│ + Add split             │  scroll
├─────────────────────────┤
│ TOTAL panel (purple)    │  fixed   ← duplicates total
│ Complete Sale • amount  │  fixed   ← duplicates total again
│ Hold | Void             │  fixed
└─────────────────────────┘
```

So the total appears 3 times (mini summary, purple panel, complete button), and the most-used controls (payment method, cash received) live inside the scroll zone.

## New layout

Three zones, with payments/cash/total/CTA all pinned:

```text
┌─────────────────────────────────────┐
│ Header: Cart · resume · clear       │  fixed
├─────────────────────────────────────┤
│                                     │
│   Cart line items (only this)       │  scroll
│   discount row at the bottom        │
│                                     │
├─────────────────────────────────────┤  ── pinned checkout dock ──
│ [Cash] [Card] [Debt]   ← segmented  │  fixed
│                                     │
│ Cash mode:                          │
│   Received [______]  [keypad]       │  fixed
│   chips: exact · 50 · 100 · 200     │  fixed
│                                     │
│ Card mode: terminal hint (compact)  │
│ Debt mode: customer select          │
│                                     │
│ Splits list (collapsible if any)    │
├─────────────────────────────────────┤
│ TOTAL  ………………………………  150.00         │  fixed
│ Received 200 · Change 50            │  (or Remaining in red)
│                                     │
│ ▶  COMPLETE SALE                    │  fixed, single CTA
│                                     │
│ [Hold]   [+ Split]   [Void]         │  fixed secondary row
└─────────────────────────────────────┘
```

### Key changes

1. **Scroll region shrinks to just cart items** (+ the small discount input, since it logically belongs to the ticket, not the payment). Everything from "Payment" onward moves into a new pinned "checkout dock".

2. **Single total/CTA block** replaces today's two duplicate cards:
   - One compact total line (Total + Change/Remaining inline) sits directly above the Complete Sale button.
   - Remove the standalone purple `pos-total-panel`. Total amount is shown once on the line and echoed once inside the CTA (kept because it confirms the charge before tapping).
   - The "Complete • amount" stays as the single primary CTA.

3. **Payment method tiles become a compact segmented control** (icon + label, single row, ~40px tall) so switching cash/card/debt is one tap and always visible.

4. **Cash received area is always visible** when method = cash. Input + keypad button + tender chips render in the pinned dock. The detailed "remaining/received/change" breakdown collapses into a single inline line under Total to save vertical space; full breakdown shows only on overflow (e.g. when received < total, show Remaining in red; when > total, show Change in green).

5. **Add Split** moves into the secondary row next to Hold/Void so it's always reachable without scrolling, and stops competing with Complete Sale for attention.

6. **Card / Debt modes** render their helper UI (terminal hint, customer select) inside the pinned dock in place of the cash input — same vertical footprint, so the layout doesn't jump when the cashier changes method.

## Technical notes

- File: `src/features/pos/components/CartPanel.tsx` only. No prop or business-logic changes; this is presentation restructuring.
- Keep the existing `aside` flex column. Replace the single `flex-1 overflow-y-auto` block with:
  - `flex-1 min-h-0 overflow-y-auto` containing only cart list + discount.
  - A new `shrink-0 border-t` "checkout dock" containing payment segmented control + method-specific UI + splits list.
  - The existing `shrink-0 border-t` action bar, simplified: one total line, one Complete button, one row of [Hold | + Split | Void].
- Preserve all existing handlers (`onPaymentMethodChange`, `onCashReceivedChange`, `handleAddSplit`, etc.) — only their containers move.
- Keep `pos-action-primary`, `cash-chip`, `pay-tile` classes; drop `pos-total-panel` usage (or restyle inline). No new CSS tokens needed; reuse existing semantic classes.
- RTL: continue using logical utilities (`ms`/`me`, `text-start`/`text-end`). No physical directions.
- Responsive: on `lg` the panel is `col-span-4`. The pinned dock must cap its own height so cart items always have room — use `max-h-[55%]` on the dock as a safety, with the cash chips wrapping.

## Out of scope

- No changes to `usePosCart`, `usePosCheckout`, types, or services.
- No visual redesign of product grid, category rail, or top bar.
- No new translations (reuse existing `t()` keys).
