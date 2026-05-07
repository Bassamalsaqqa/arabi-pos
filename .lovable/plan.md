
# Visual Pass 2 — Back-office Visual Consistency

Extend the warm commerce visual language already shipped on the POS screen across the rest of the app. UI/styling only. No backend, no API/contract changes, no new features, no workflow changes. Tests must keep passing.

All work uses utility classes already present in `src/index.css` (`.surface-panel`, `.surface-soft`, `.surface-selected`, `.interactive-card`, `.status-pill[-success|-warning|-danger|-info|-neutral|-primary]`, `.money-pill`, `.section-label`, `.data-table`, plus existing `.stat-tile`, `.card-surface`). Logical Tailwind utilities only (`ms/me/ps/pe/start/end`).

## Shared building blocks (small, additive)

1. `src/components/PageHeader.tsx`
   - Stronger title hierarchy: small uppercase eyebrow above title (optional `eyebrow` prop), tighter `text-xl sm:text-2xl` weight-700, subtitle muted, action area aligned to end with `gap-2`.
   - Add bottom hairline divider option, keep density compact (mb-5 not mb-6).
   - `EmptyState` gains optional `icon` prop with rounded icon container using `surface-soft`.
   - `StatTile` keeps API; tone classes mapped to new semantic tokens (`success-soft`, `warning-soft`, `info-soft`, `destructive-soft`, `primary-soft`).

2. New tiny helper `src/components/StatusPill.tsx` (pure presentational, no logic):
   - Props: `tone: "success"|"warning"|"danger"|"info"|"neutral"|"primary"`, `children`, optional `icon`.
   - Renders `<span class="status-pill status-pill-{tone}">…</span>`.
   - Used to normalize all badges across pages.

3. New tiny helper `src/components/Money.tsx`:
   - Props: `value: number`, `variant?: "plain"|"pill"`, optional `currency` from store.
   - Plain variant returns `<span class="num money">…</span>`; pill variant wraps with `.money-pill`. Used in tables/order totals/dashboard.

4. New `src/components/DataTable` is **not** introduced — to avoid rewrites, we just apply the `.data-table` className to existing `<table>` elements (or to the shadcn `Table` wrapper via `className`).

## App shell / Sidebar (`src/app/AppShell.tsx`)

- Brand block: replace flat gradient square with rounded `surface-selected`-style container using `--sidebar-primary` background, subtle inner shadow.
- Nav rows:
  - default: muted text, icon in 28×28 rounded container with `bg-sidebar-accent/40`.
  - hover: `bg-sidebar-accent`, icon container brightens.
  - active: `bg-sidebar-active-background text-sidebar-active-foreground`, leading 3px accent bar (`before:`) in `--sidebar-primary` using logical inset (`before:inset-inline-start-0`).
- Section dividers between groups: POS / Operations / Catalog / Reports / Admin (using `section-label` mini headers, no business reorg, just visual grouping of existing items).
- Footer user block: avatar in `surface-selected`, role displayed as `status-pill-info` mini-pill.
- Locale toggle becomes a quiet `pos-action-secondary`-styled button.
- Mobile top bar: replace `bg-gradient-primary` POS button with `pos-action-primary` size-sm variant; title gets eyebrow.
- RTL preserved (already uses `start/end` and `rtl:rotate-180`).

## Dashboard (`src/features/dashboard/DashboardPage.tsx`)

- Wrap content into 4 visual groups with `section-label` headers:
  1. Today performance (existing stat tiles, retoned per semantic palette).
  2. Cash / session status (single wide `surface-panel` with current session indicator using `status-pill-info` / `status-pill-warning` if closed).
  3. Alerts (low-stock list as a `surface-panel` with `status-pill-warning`/`status-pill-danger` per row, urgent visual: leading accent bar).
  4. Recent activity (compact `.data-table`).
- StatTile icons containerized via existing `tone` prop, semantic mapping fixed.
- `DemoLimitationsCard` integrated as a `surface-soft` panel inside the page grid (not floating), with `status-pill-info` "Demo" label.

## Back-office tables

For each page below, the change pattern is identical and minimal:
- Page header: switch to upgraded `PageHeader` (add eyebrow + subtitle where existing copy supports it; otherwise leave subtitle).
- Filter/search row: wrap in `.surface-panel p-3 flex flex-wrap items-center gap-2` to look like a control bar instead of raw inputs. Add `.section-label` "Filters".
- Table: add `data-table` class to existing `<table>` (or `Table` via `className`); keep shadcn cells.
- Status columns: replace ad-hoc `Badge` with `<StatusPill tone="…">` using the normalized mapping below.
- Money columns: wrap in `<Money>` (plain in cells, pill for totals/footer rows).
- Action column: icon buttons get a shared `h-8 w-8 rounded-lg hover:bg-muted` shell; destructive icons use `text-destructive hover:bg-destructive/10`.
- Empty result: `EmptyState` with icon.

Pages touched (file paths):
- `src/features/products/ProductsPage.tsx`
- `src/features/orders/OrdersPage.tsx`
- `src/features/expenses/ExpensesPage.tsx`
- `src/features/supplier-bills/SupplierBillsPage.tsx`
- `src/features/customer-debts/CustomerDebtsPage.tsx`
- `src/features/cash-sessions/CashSessionsPage.tsx`
- `src/features/users/UsersPage.tsx`
- `src/features/admin/AdminDashboardPage.tsx`
- `src/features/reports/ReportsPage.tsx`

No business logic, no query/mutation, no API changes.

## Status badge normalization (mapping)

```text
success  → completed, paid, active, open session, in stock
warning  → partial, low stock, due soon, demo limitation
danger   → voided, overdue, out of stock, inactive (destructive), refunded
info     → card, demo info, session indicator, note
neutral  → not tracked, archived, n/a
primary  → selected filter, currently-active workflow
```

Implemented by replacing existing `Badge variant=…` usages with `<StatusPill tone=…>`. Translation keys unchanged.

## Products page specifics

- Product name cell: 36×36 rounded `surface-soft` container for image/initial + name + SKU below in `text-xs text-muted-foreground num`.
- Stock cell: number + `StatusPill` (success/warning/danger).
- Price/cost columns: `<Money plain>`; margin shown in `status-pill-neutral`.
- Filter bar: search input + category select + status toggle group (active uses `surface-selected`).
- Action group consolidated into icon row.

## Orders page specifics

- Tabs (All/Open/Completed/Voided) get clear selected state using existing shadcn Tabs + add `data-[state=active]:surface-selected` styling via className.
- Order rows: status pill normalized; total in `money-pill`; refund/void icons in destructive style with confirm dialog already in place (untouched).
- Order detail dialog/footer (if present): total area uses `pos-total-panel` mini variant.

## Expenses + Supplier Bills + Customer Debts + Cash Sessions

- Payment method badges → `status-pill-info` (card), `status-pill-neutral` (cash), `status-pill-primary` (transfer).
- Cash session indicator chip: `status-pill-info` with dot.
- Bill status: paid=success, partial=warning, overdue=danger, draft=neutral.
- Supplier detail drawer (existing): summary tiles use `stat-tile`; history rows use `.data-table`.
- Cash sessions table: open=success, closed=neutral, variance>0 shows `status-pill-warning`.

## Reports

- Each report section wrapped in `surface-panel` with `section-label` header.
- Export buttons styled as `pos-action-secondary` (quiet).
- KPI numbers use `text-2xl font-bold num` with semantic tone hint underneath.
- No chart library changes — only container/spacing.

## Settings

- Existing `SettingsSection` upgraded: eyebrow `section-label`, grouped inside `surface-panel`, form rows in 2-col grid on `lg`.
- Operating mode selector: 3 cards using `interactive-card` + `interactive-card-selected` for active mode (Retail/Food/Hybrid).
- Theme/receipt/sidebar preview cards (if present) wrapped in `surface-soft`.
- No new settings.

## Dialogs / Sheets / Empty states

- Add a small wrapper convention (no new component): dialog headers use eyebrow + title pattern; footers right-align primary, use `pos-action-secondary` for cancel.
- `EmptyState` used wherever lists are empty (products with no filter match, orders, expenses, etc.).

## Button cleanup

- Remove inline `bg-gradient-primary` from generic primary buttons in back-office headers; rely on default `Button` variant which already maps to `--primary`.
- Floating POS quick-access FAB keeps gradient (it's the hero CTA).
- Destructive actions: `variant="ghost"` + `text-destructive hover:bg-destructive/10` for icon buttons; `variant="destructive"` only inside confirm dialogs.

## Files likely touched

```
src/index.css                                    (only minor: add 1-2 helper rules if needed for tabs/active)
src/app/AppShell.tsx
src/components/PageHeader.tsx
src/components/DemoLimitationsCard.tsx
src/components/StatusPill.tsx                    (new)
src/components/Money.tsx                         (new)
src/features/dashboard/DashboardPage.tsx
src/features/products/ProductsPage.tsx
src/features/orders/OrdersPage.tsx
src/features/expenses/ExpensesPage.tsx
src/features/supplier-bills/SupplierBillsPage.tsx
src/features/customer-debts/CustomerDebtsPage.tsx
src/features/cash-sessions/CashSessionsPage.tsx
src/features/users/UsersPage.tsx
src/features/admin/AdminDashboardPage.tsx
src/features/reports/ReportsPage.tsx
src/features/settings/SettingsPage.tsx
src/features/settings/components/SettingsSection.tsx
```

No file under `src/features/pos/**` is modified (already done in Pass 1). No file under `src/services/**` or `src/types/**` is touched.

## Verification

Run at the end and report exact output:
```
npm run build
npm run lint
npm run test
```

Acceptance:
- Build succeeds.
- Lint clean (or pre-existing warnings only — no new errors).
- 30/30 tests still pass.
- Manual visual check: AR + EN, sidebar collapsed/open, dashboard, each table page, one dialog.

## Out of scope / known limitations

- No animation library changes.
- No new translation keys (reuse existing).
- Charts retain current rendering library.
- Mobile drawer interactions unchanged beyond styling.
- Dark mode tokens already exist; only spot checks, no dark-mode-specific redesign.
