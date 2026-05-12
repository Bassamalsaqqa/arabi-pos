
## Goal

Take the 10 hover-animated buttons from the uploaded `index-4.html` / `style-4.css` and turn them into reusable, themed, RTL-safe button variants in our design system, then wire each variant into the actions in the app whose **nature matches its motion**.

Nothing about business logic, data flow, or routing changes — only how certain buttons look and animate.

## Reasoning About Each Button

Looking at the source, the 10 buttons fall into clear behavioral families. Each animation "says" something different, so each should map to actions whose semantics match.

| # | Style | What the motion communicates | Best fit in our app |
|---|-------|------------------------------|---------------------|
| 1 | **Gradient Sweep** | Bold, confident, primary | Main page CTAs: Login submit, Save Settings, Checkout/Charge total in POS, Create primary entity |
| 2 | **Icon Swap (pill + tooltip + download icon)** | "Take this away with you" | Export / Download actions: Export CSV in Reports, Orders, Supplier Bills, Customer Debts |
| 3 | **Spark (gradient ring draws in)** | Subtle, smart, secondary | Secondary actions on neutral surfaces: Apply filter, Refresh, Apply starter preset, "Reset to defaults" in Settings |
| 4 | **Circle Expand (arrow circle grows)** | Forward motion / proceed | Navigation forward: "Continue" on Select Store, "Next" steps in dialogs, "Open Session" entry CTA on Cash Sessions empty state |
| 5 | **Shine (gradient + light streak)** | Premium, marketed | Plan / billing / upgrade: Admin Plans page CTAs, "Upgrade plan", Subscription actions |
| 6 | **Typewriter (Prompt → Sent)** | "I sent something" | Send actions with confirmation: Send receipt / email receipt in `ReceiptDialog`, Send invoice in admin invoices, Send test notification in Settings |
| 7 | **Flip (Deploy → Launched)** | Commit / go-live | State-flip actions: Open Cash Session, Close Session, Publish (admin), Apply changes in users/roles |
| 8 | **Expand (icon-only refresh)** | Repeat / reload | Icon-only refresh & sync buttons in tables: Reports refresh, Orders refetch, Audit refresh |
| 9 | **Badge Arrow (NE arrow with copy trail)** | "Go somewhere / view more" | Inline "Explore / View / Details" links: open Order details, View Report, Read docs link, "View bill", "Open audit entry" |
| 10 | **Warp (ring contracts + trail)** | High-stakes initiate | Heavy / destination-changing actions: Charge in POS checkout, Confirm refund in `RefundDialog`, Confirm close-session, Destructive confirms in `AlertDialog` |

These are role-based, not page-based — the same variant can appear in multiple places where the action's nature matches.

## Architecture

1. **New file `src/components/ui/animated-button.tsx`**
   - Re-exports our existing `Button` API (asChild, size, etc.) but adds a new `variant` set: `sweep | iconSwap | spark | circleExpand | shine | typewriter | flip | expand | badgeArrow | warp`.
   - Built with `cva` like `button.tsx`, so `<AnimatedButton variant="sweep">Save</AnimatedButton>` works.
   - Each variant renders the inner DOM the animation needs (e.g. flip needs front/back spans, icon-swap needs text + icon stacked, warp needs ring + trail spans). Consumers still just pass `children` for the label; secondary labels (`doneLabel`, `tooltip`, `icon`) are optional props with sensible defaults.
   - Forwards `ref`, accepts `className`, supports `disabled`, `aria-label`, keyboard focus (`:focus-visible` triggers the same animation as `:hover`, matching the source CSS).

2. **New file `src/components/ui/animated-button.css`** (imported once from `src/index.css`)
   - Ports the 10 variant CSS blocks from `style-4.css`.
   - All hardcoded hex colors are replaced with our semantic HSL tokens: `--grad-start` → `hsl(var(--primary))`, `--grad-end` → `hsl(var(--accent))`, `--surface` → `hsl(var(--card))`, `--text` → `hsl(var(--foreground))`, `--border` → `hsl(var(--border))`, etc. No new raw colors are introduced.
   - Replaces physical `left/right` with logical `inset-inline-start/end`, and adds `[dir="rtl"]` overrides for the directional animations (Sweep direction, Shine streak, Badge Arrow trajectory, Warp trail) so motion still reads "forward" in Arabic.
   - Keeps the `prefers-reduced-motion` block from the source.

3. **Token additions in `tailwind.config.ts` / `src/index.css`** (only if missing):
   - Confirm `--accent` exists in both themes (it does).
   - Add a `--gradient-cta: linear-gradient(135deg, hsl(var(--primary)), hsl(var(--accent)))` token for reuse by Sweep / Shine / Flip back / Icon Swap.

4. **Wire variants into the app** — surgical replacements only on the actions listed in the table above. For each call site, swap the existing `<Button>` for `<AnimatedButton variant="…">` and keep all handlers, disabled state, loading state, and labels identical.

   Concrete touch list (frontend only, no logic changes):
   - `src/features/auth/LoginPage.tsx` — submit → `sweep`
   - `src/features/auth/SelectStorePage.tsx` — continue → `circleExpand`
   - `src/features/pos/components/CartPanel.tsx` — Charge total → `warp`
   - `src/features/pos/components/RefundDialog.tsx` — confirm refund → `warp`
   - `src/features/pos/components/ReceiptDialog.tsx` — Send / Email → `typewriter`
   - `src/features/cash-sessions/CashSessionsPage.tsx` — Open Session / Close Session → `flip`; empty-state primary → `circleExpand`
   - `src/features/settings/SettingsPage.tsx` — Save → `sweep`; Reset / Apply preset → `spark`
   - `src/features/reports/ReportsPage.tsx` — Export → `iconSwap`; refresh icon → `expand`; "View report" links → `badgeArrow`
   - `src/features/orders/OrdersPage.tsx` — Export → `iconSwap`; refresh → `expand`; row "View" → `badgeArrow`
   - `src/features/supplier-bills/SupplierBillsPage.tsx` and `customer-debts/CustomerDebtsPage.tsx` — Export → `iconSwap`; row "View" → `badgeArrow`
   - `src/features/admin/AdminPlansPage.tsx`, `AdminSubscriptionsPage.tsx`, `AdminInvoicesPage.tsx` — Upgrade/Plan CTAs → `shine`; Send invoice → `typewriter`; Refresh → `expand`
   - `src/features/admin/AdminAuditPage.tsx` — refresh → `expand`; row open → `badgeArrow`
   - Generic destructive confirms inside `AlertDialog` action button — opt-in `warp` only where the confirm is heavy (e.g. delete tenant, close session). Soft confirms keep the current style.

5. **Out of scope** (unchanged): `Button` itself stays the canonical primitive for everything not in the table above. Toolbar icon buttons, table row buttons, dropdown items, sidebar nav, tabs, chip toggles, and pagination keep using the standard `Button` / `Toggle` to preserve density and avoid visual noise. Toasts, dialogs, and the recently-fixed scale popup are untouched.

## Technical Notes

- Variants use `cva` so you can still combine with `size`, `disabled`, and `className`. `asChild` is supported only for variants whose root is a single element (sweep, shine, badgeArrow, expand, spark, warp); flip / icon-swap / circle-expand / typewriter need their internal DOM, so `asChild` is rejected at the type level for those.
- All animations are CSS-only — no JS, no new dependencies, no runtime cost when idle.
- Theme-awareness is automatic because every color resolves through tokens; light/dark just works.
- RTL: Sweep direction, Shine streak X-axis, Badge Arrow vector, and Warp trail are mirrored via `[dir="rtl"]` rules so the motion always reads "forward" in the active reading direction. Vertical motions (Icon Swap, Typewriter cursor, Flip Y-axis, Spark draw) are direction-agnostic and need no override.
- Accessibility preserved: `:focus-visible` triggers the same animation state as `:hover`; `aria-label` is forwarded; reduced-motion users get the static end-state.

## Verification

- `npm run build` after changes.
- Manually exercise: POS Charge, RefundDialog confirm, Cash Sessions Open/Close, Settings Save, Reports Export + refresh, Admin Plans CTA, ReceiptDialog Send, Login submit, Select Store continue.
- Toggle Arabic/English on Settings to confirm RTL motion direction.
- Toggle dark/light to confirm gradient tokens render correctly in both themes.
- Toggle "Reduce motion" in OS to confirm animations collapse to instant transitions.

## Open Question

The mapping above is my recommendation based on each animation's semantic. If you'd rather assign a specific button to a different action (e.g. use `flip` for POS Charge instead of `warp`, or use `shine` everywhere "premium" feels right), tell me which swaps you want before I implement.
