# POS visual / art-direction pass

Frontend visual only. No backend, no API, no workflow changes. Tests must stay green.

## Direction

Move the app away from generic teal SaaS toward warm modern commerce:
- Warm off-white canvas (subtle radial highlights), deep ink text
- Mature commerce green primary (replaces the pale teal), warm amber accent
- Stronger semantic palette with `*-soft` companions (success / warning / info / destructive)
- Stronger borders, clear focus ring, tabular numerals everywhere money appears
- Selected/active states get filled surfaces + 2px ring, never just a hover tint

No new pages, no new features, no token renames that break Tailwind classes already used in the codebase (`primary`, `primary-soft`, `accent`, `accent-soft`, `success`, `warning`, `info`, `destructive`, `muted`, `card`, `sidebar-*` all keep their names — values change).

## 1. `src/index.css` — design tokens + component classes

Replace the palette HSL values; add new tokens (`--surface-soft`, `--surface-raised`, `--success-soft`, `--warning-soft`, `--info-soft`, `--destructive-soft`, `--border-strong`, `--shadow-xs`, `--shadow-inset`, `--gradient-canvas`).

Add reusable `@layer components` classes (used by the patches below; not pushed into every page in this pass):

- `.surface-panel` · `.surface-soft` · `.surface-selected` · `.surface-warning` · `.surface-danger`
- `.interactive-card` · `.interactive-card-selected`
- `.status-pill` + `-success/-warning/-danger/-info/-neutral/-primary`
- `.money-pill` · `.section-label`
- `.pos-canvas` · `.pos-status-strip` · `.pos-total-panel` · `.pos-receipt-card`
- `.pos-action-primary` · `.pos-action-secondary`
- `.cash-chip` (banknote-style) · `.pay-tile` + `.pay-tile-active`
- `.data-table` (opt-in table polish)

Body gets a fixed warm radial-gradient canvas. `.num` gets tighter tracking and money LTR isolation helper.

## 2. POS canvas, status bar, category rail (`src/features/pos/PosPage.tsx`, `PosStatusBar.tsx`, `CategoryRail.tsx`)

- PosPage root → `.pos-canvas` instead of `bg-muted/30`.
- StatusBar → `.pos-status-strip` (dark brand strip), live session dot becomes a small filled chip with text legible on dark.
- CategoryRail:
  - selected button: filled `bg-primary text-primary-foreground` with a 3px start-edge accent bar
  - inactive: `hover:bg-surface-soft`
  - count rendered as a small rounded badge instead of dimmed plain number
  - "All categories" gets a tiny sparkles-style indicator so it reads as intentional

## 3. Product grid (`ProductGrid.tsx`)

- Search field becomes a real "scan field": thicker border, `font-mono` placeholder hint, scanner button on the right rendered as a brand chip (filled primary on hover) with a subtle `Scan` label on wider screens.
- Layout toggle group: filled active state with shadow.
- Favorites toggle button: filled amber when active.
- ProductCard:
  - uses `.interactive-card`, hover lifts -1px
  - image area gets a subtle inner ring + soft top gradient overlay, removing the "plain square jpg" feel
  - price moves into a `.money-pill` at the bottom-end corner
  - modifier badge → `.status-pill-primary`; out-of-stock → `.status-pill-danger`; low → `.status-pill-warning` (no raw amber-500)
  - pin button: filled amber when pinned, neutral otherwise

## 4. Cart panel (`CartPanel.tsx`)

- Header tightened, secondary actions use ghost buttons; clear-cart icon-only on small screens.
- Empty state: receipt icon, helper line, fixed visual weight.
- Line items: `.interactive-card`-style rows, qty stepper buttons get larger touch targets (10×10), line total uses `.money-pill`, remove button is a small ghost icon button with hover-destructive.
- Totals block split into:
  - light subtotal/discount rows
  - dedicated `.pos-total-panel` (dark green gradient) for the **Total** with eyebrow label and big tabular amount
- Payment method buttons → `.pay-tile` / `.pay-tile-active` with icon + label.
- Cash received panel → `.pos-receipt-card` with quick-tender buttons rendered as `.cash-chip` (banknote chips); first option uses `.cash-chip-strong`.
- Remaining/change due gets `.surface-danger` or `.surface-soft` block with success-tinted change.
- Complete sale button → `.pos-action-primary` (premium gradient + glow + inset highlight); disabled state visibly muted.
- Hold/Void → `.pos-action-secondary`; void uses a destructive text tone but not a screaming red fill.

## 5. Stat tiles, dashboard, demo card (`src/components/PageHeader.tsx`, `DashboardPage.tsx`, `DemoLimitationsCard.tsx`)

- `StatTile` icon container expands the tone map (`primary` keeps soft green, `success` warmer, etc.) and receives a subtle gradient background via `.stat-tile`.
- Section labels on the dashboard use `.section-label`.
- Low-stock card on the dashboard gets a left accent bar and the items become `.status-pill-warning` rows.
- `DemoLimitationsCard` uses `.surface-warning` instead of plain info bg, icon container, and a tighter chip layout — still dismissible.

## 6. Page header / shared back-office polish

- `PageHeader` title uses tighter tracking; subtitle uses `.section-label` look.
- `EmptyState` gets icon slot + softer dashed border surface.
- Apply `.data-table` opt-in classes to the SupplierBills, Orders, Products, Expenses tables for consistent header background, hover row, padding.
- Status badges across these pages migrate to `.status-pill-*` instead of one-off `bg-success/15` strings (no behavior change, only className swaps).

## 7. Selected states audit

- Sidebar active: keep existing `--sidebar-active-*` tokens, but bump contrast (already in token update).
- Tabs/filters in Reports/Orders/Products: use `.pay-tile`-style or `.surface-selected` to match category rail.
- Active language toggle in i18n switcher: filled primary.
- All semantic chips re-mapped:
  - paid / completed / in stock / open → success
  - low / partial / due soon / demo → warning
  - out / voided / overdue / destructive → danger
  - card / admin / demo info → info
  - active workflow selection → primary

## 8. Constraints I will respect

- No changes to `src/services/api/*`, `src/types`, mock data, hooks, or any test.
- All Tailwind class names that other components already reference (`primary`, `accent`, `success`, etc.) keep working — only HSL values change.
- Logical Tailwind utilities only (`ms/me/ps/pe/start/end/text-start/text-end`, `border-s/border-e`).
- Arabic stays Cairo, English stays Inter; money/SKU/barcode keep `dir="ltr"` isolation.
- No glassmorphism spam, no neon, no animation gimmicks. One subtle background gradient on the canvas, one on the total panel — that's it.

## 9. Verification

After edits run:

```
npm run build
npm run lint
npm run test
```

Report exact output. The 30 existing tests must remain green; 0 lint errors expected (pre-existing warnings are fine).

## Out of scope

- New pages, new features, new dialogs.
- Backend, Supabase, DB, real scanner, real payments.
- Recipe editor.
- Sidebar restructure (only color contrast tweaks via tokens).
