# Light/Dark Mode — Second Pass

The toggle ships, but several surfaces are still locked to one mode. This pass makes **every** chrome surface (sidebar, tenant header/topbar, admin header, admin login, POS status strip, POS total panel) respond properly to light vs. dark, then audits the remaining hardcoded colors.

## Problems found

1. **Sidebar is permanently dark.** `--sidebar-*` tokens in `:root` use the same dark navy as `.dark`. In light mode, the sidebar still looks like a dark slab next to a cream page → no real "light theme."
2. **POS status strip / total panel** use literal `hsl(220 30% 13%)` — they are dark in both modes. In light mode they read as out-of-system black bars.
3. **Admin header** uses an inline `linear-gradient(... hsl(220 32% 11%) ...)` style — dark in both modes.
4. **Admin login** uses `bg-slate-900 text-white` on the brand panel, primary button, and mobile logo — fixed dark in both modes.
5. **Mobile topbar** (`bg-background/80 backdrop-blur`) — already adapts, fine.
6. **Tenant LoginPage** brand panel uses `bg-gradient-primary` — fine in both modes (brand vivid).
7. **Receipt** is `bg-white text-black` on purpose (print) — leave.
8. **CartPanel / CategoryRail** `text-white/...` — they live inside the always-dark POS total panel. Once that panel adapts (point 2), these need the same treatment.

## Strategy

Two clean approaches; this plan uses **A** for the sidebar and POS panels (true theming), and keeps the **admin header dark in both modes** because it's a brand control plane (think Vercel/Stripe admin) — but verifies it stays legible against a light page body.

### A. Add light-mode values to the existing tokens

- `--sidebar-*` (in `:root` only) → light values: white background, slate text, subtle borders, primary-tinted active. Dark mode keeps current values.
- New tokens `--pos-strip-bg`, `--pos-strip-fg`, `--pos-strip-border`, `--pos-total-bg-from`, `--pos-total-bg-to`, `--pos-total-fg`, `--pos-total-muted` defined for both modes.
- `.pos-status-strip` and `.pos-total-panel` use those tokens.

### B. Admin chrome

- Keep admin header gradient as a fixed dark brand surface (consistent with PosStatusBar style for the "operator/admin" feeling), but **verify** the body, cards, tables, nav active state still pop against light AND dark page backgrounds.
- Replace `bg-slate-900` in `AdminLoginPage` with `bg-sidebar` (which now adapts) or keep dark — see "Decisions" below.

## Files to edit

1. **`src/index.css`**
   - In `:root`: redefine `--sidebar-*` to a light palette:
     - `--sidebar-background: 0 0% 100%` (or `36 30% 99%` to match cream page)
     - `--sidebar-foreground: 220 28% 18%`
     - `--sidebar-muted-foreground: 220 10% 46%`
     - `--sidebar-active-background: 158 50% 94%` (primary-soft tint)
     - `--sidebar-active-foreground: 158 56% 22%`
     - `--sidebar-primary: 158 56% 32%`
     - `--sidebar-primary-foreground: 0 0% 100%`
     - `--sidebar-accent: 36 24% 94%`
     - `--sidebar-accent-foreground: 220 28% 18%`
     - `--sidebar-border: 36 16% 88%`
     - `--sidebar-ring: 158 56% 38%`
   - Dark `.dark` block keeps its existing dark sidebar tokens.
   - Add new tokens (both modes):
     - Light: `--pos-strip-bg: 220 32% 13%; --pos-strip-fg: 36 18% 92%; --pos-strip-border: 220 24% 18%;` (POS strip stays dark in both — it's the operator chrome) — OR adapt to a light slate. **See Decisions below.**
   - For `.pos-canvas` light variant: keep the warm radial tints (already fine).

2. **`src/app/ThemeProvider.tsx`**
   - The brand-preset `applyToRoot` currently overwrites `--sidebar-*` with dark navy values from each preset. This breaks the new light sidebar. Fix: **only** write sidebar overrides when the resolved color mode is `dark`. Concretely: read `document.documentElement.classList.contains('dark')` and conditionally skip the sidebar property writes (or write light-tinted equivalents derived from `theme.primary`). Default presets (`teal`, `indigo`, etc.) lose their sidebar overrides for now — acceptable since user requested proper light/dark.
   - Subscribe to color mode changes by re-running the apply when the `dark` class toggles (use a `MutationObserver` on `documentElement.classList`, or import `useColorMode` and re-apply on `resolved` change).

3. **`src/features/admin/AdminShell.tsx`**
   - Keep the dark gradient header (intentional brand bar).
   - Verify the page `<main>` uses `bg-background` (it does via the wrapping `<div className="min-h-screen bg-background">` — fine, adapts).
   - No code change needed beyond what's already shipped.

4. **`src/features/admin/AdminLoginPage.tsx`**
   - Replace `bg-slate-900` brand panel with `bg-gradient-to-br from-[hsl(220_32%_11%)] via-[hsl(220_30%_14%)] to-[hsl(158_40%_16%)]` (matches admin header) — already dark by design.
   - Mobile logo: change `bg-slate-900 text-white` → `bg-gradient-primary text-primary-foreground`.
   - Submit button: replace `bg-slate-900 hover:bg-slate-800 text-white` with default `Button` (uses primary token, adapts).
   - Add `<ThemeToggle />` next to language toggle on this page too.

5. **`src/app/AppShell.tsx`**
   - The `MobileTopBar` `<header>` already uses `bg-background/80` — adapts. No change.
   - Sidebar markup already uses `bg-sidebar text-sidebar-foreground border-sidebar-border` — once tokens go light, it becomes light automatically.
   - Verify the floating "show sidebar" tab (`bg-sidebar text-sidebar-muted ...`) still reads correctly when sidebar is light. It will (uses tokens).

6. **POS dark-on-dark elements** (already inside the always-dark `pos-status-strip` and `pos-total-panel` — these stay dark per Decision #2 below):
   - `src/features/pos/components/PosStatusBar.tsx` — no change.
   - `src/features/pos/components/CartPanel.tsx` — no change to white/X classes inside `pos-total-panel`.
   - `src/features/pos/components/CategoryRail.tsx` — no change.

## Decisions (calling these now to keep scope tight)

1. **Sidebar adapts** to light/dark (white sidebar in light mode, dark navy in dark mode). This is the most visible "second pass" win.
2. **POS status strip and total panel stay dark in both modes.** They're the operator HUD and the dark slab makes the cart/keypad pop against the cream POS canvas. (Same rationale as admin header.) This avoids touching ~6 child components that style themselves white-on-dark.
3. **Admin header stays dark in both modes** for the same reason.
4. **Brand presets** lose their per-preset sidebar overrides (the `sidebarBackground` etc. on `THEME_PRESETS`). The sidebar becomes mode-driven, not preset-driven. Tradeoff: the "Indigo" preset no longer gives an indigo sidebar tint. We can re-introduce per-preset sidebar accents later if requested.

## Verification

- `npm run lint` and `npm test` (52 tests).
- Manual matrix: toggle Light / Dark / System on `/`, `/pos`, `/orders`, `/products`, `/settings`, `/admin`, `/admin/tenants`, `/login`, `/admin/login` — in EN and AR.
- Check: sidebar text contrast, active-route pill, branch switcher dropdown, language/theme buttons, user card.
- Check: admin nav active underline still visible.
- Check: dialogs/popovers/dropdowns inherit correctly (already token-driven).

## Risks

- Brand `ThemeProvider` is the trickiest piece — its `MutationObserver` re-apply must not loop. Will guard by comparing the class set before writing.
- The current `THEME_PRESETS` "sidebar*" fields become inert. If the user later wants colored sidebars per preset, we re-introduce them as light-mode tints.
