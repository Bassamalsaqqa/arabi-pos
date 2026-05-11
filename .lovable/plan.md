# Implement Light/Dark Mode (Proper)

Add a real, persistent color-mode system that toggles `light` / `dark` / `system` and applies cleanly to **every** surface: tenant app shell, admin/control plane, sidebar, POS, dialogs, cards, and login.

## Scope

**In scope** (frontend only, no business logic changes):
- Dark mode tokens already exist in `src/index.css` under `.dark` — keep & polish.
- Add a `ColorModeProvider` (separate from existing `ThemeProvider` which only handles brand color presets).
- Add a `ThemeToggle` UI control (dropdown: Light / Dark / System).
- Wire it into the tenant sidebar footer + admin shell topbar.
- Audit and fix hardcoded light-only surfaces so the dark theme renders correctly everywhere.

**Out of scope:** changing the brand color presets, adding new pages, backend.

## Files to add

1. `src/app/ColorModeProvider.tsx`
   - Context with `mode: 'light' | 'dark' | 'system'`, `resolved: 'light' | 'dark'`, `setMode`.
   - Persists to `localStorage` under `pos.colorMode`.
   - Listens to `prefers-color-scheme` when mode === 'system'.
   - Toggles the `dark` class on `document.documentElement` and sets `<meta name="color-scheme">`.
   - SSR-safe (checks `typeof window`).

2. `src/components/ThemeToggle.tsx`
   - shadcn `DropdownMenu` with Sun/Moon/Monitor icons (lucide).
   - Two variants via prop: `"sidebar"` (matches sidebar tokens) and `"topbar"` (matches admin dark header — `text-white/85 hover:bg-white/10`).
   - i18n labels: `theme.light`, `theme.dark`, `theme.system`, `theme.toggle`.

## Files to edit

1. `src/App.tsx` — wrap tree with `<ColorModeProvider>` (above `ThemeProvider`).
2. `src/i18n/dictionaries.ts` — add `theme.*` keys (EN + AR).
3. `src/app/AppShell.tsx`
   - Add `<ThemeToggle variant="sidebar" />` in the sidebar footer (next to the language toggle).
   - Add `<ThemeToggle />` to the `MobileTopBar` row.
4. `src/features/admin/AdminShell.tsx` — add `<ThemeToggle variant="topbar" />` in the header action group (alongside the existing white/10 buttons). The admin header is intentionally dark-on-dark in both modes; the toggle still controls the rest of the admin pages (cards, tables, dialogs).
5. `src/index.css`
   - `.pos-canvas` currently uses light-only radial tints — add a `.dark .pos-canvas` rule with darker tints over `hsl(var(--background))`.
   - `.pos-receipt-card` has a hardcoded light gradient — switch the gradient to use `hsl(var(--card))` → `hsl(var(--surface-soft))` so it adapts.
   - `.stat-tile` same fix (use card/surface-soft tokens).
   - `.cash-chip` gradient: replace hardcoded `hsl(36 50% 98%)` → use surface tokens.
   - `body` gradient-canvas already token-driven (good).
6. `src/features/auth/LoginPage.tsx` — keep the brand-gradient hero panel as-is in both modes (it's meant to be vivid). Add a small `<ThemeToggle />` in the top corner of the form panel so users can switch before signing in.

## Behavior

- Default mode: `system` (matches OS preference).
- Switching is instant; no flash because the script reads `localStorage` synchronously in the provider's `useState` initializer and applies the class before paint.
- Mode is independent of the existing brand `ThemeProvider` (color presets) — both can be active.
- All shadcn primitives (dialog, popover, dropdown, sheet, toast) already consume `--background/--foreground/--card/--border/--muted/--popover` tokens, so they get dark mode for free.
- POS status strip stays dark in both modes (it's the brand bar, like the admin header).

## Verification

- `npm run lint`
- `npm test`
- Manual: toggle Light → Dark → System on `/`, `/pos`, `/orders`, `/products`, `/settings`, `/admin/overview`, `/login`. Verify cards, tables, dialogs, dropdowns, sidebar, and POS cart all read correctly with no white-on-white or invisible borders. Test in both EN and AR.

## Risks / Notes

- Brand `ThemeProvider` currently writes a light-tuned `--gradient-primary` etc. via inline styles on `:root`. Those values are fine in dark mode (gradients on primary are vivid in both). No change needed there.
- The admin shell topbar uses literal white tokens by design — unchanged. Only the page body adapts.
