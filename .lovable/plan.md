# Why the New Day Mode Looked "Half-Done" — Theme Override Fix

## Root cause

The new indigo tokens in `src/index.css` are correct, but the app has a `ThemeProvider` that re-applies the **store appearance** to the root element on every render:

```
:root style="--primary: 168 76% 36%; --primary-glow: 168 76% 46%; --primary-soft: 168 70% 94%;
            --accent: 38 92% 50%; --gradient-primary: ...teal...; --shadow-glow: ...teal..."
```

These inline styles win over my new `:root` CSS. So everything that consumes `--primary`, `--accent`, `--gradient-primary`, `--shadow-glow`, `--ring`, `--accent-soft` — i.e. **buttons, popups (Dialog, DropdownMenu, Popover, Tooltip), Sonner toasts/notifications, focus rings, primary cards** — still rendered teal.

Three places hold the legacy teal defaults plus a localStorage cache:

1. `src/app/ThemeProvider.tsx` → `DEFAULT_THEME` and the `"teal"` preset
2. `src/services/api/store.ts` → fallback theme used when adapting a Store
3. `src/services/api/mockData.ts` → seeded store appearance
4. `localStorage["pos.theme"]` → stale teal persisted on every browser

## Fix

Update the default appearance to indigo (matching `index.css`), keep all named presets (teal/rose/emerald/amber/slate stay as user-selectable), and bump the localStorage key so stale theme is dropped on next load.

### New default appearance values

```ts
{
  primary:        "234 70% 56%",
  primaryGlow:    "234 80% 66%",
  primarySoft:    "234 90% 95%",
  accent:         "262 70% 60%",
  accentForeground: "0 0% 100%",
  accentSoft:     "262 80% 96%",
  sidebarBackground:        "222 30% 10%",
  sidebarForeground:        "220 16% 90%",
  sidebarMutedForeground:   "220 12% 68%",
  sidebarActiveBackground:  "234 40% 22%",
  sidebarActiveForeground:  "0 0% 100%",
}
```

### Files edited

1. **`src/app/ThemeProvider.tsx`**
   - Replace `DEFAULT_THEME` body with the indigo values above.
   - Rename `LS_KEY` from `"pos.theme"` → `"pos.theme.v2"` so old teal cache is invalidated.
   - Keep the existing `THEME_PRESETS` array intact (teal preset stays opt-in for users who want it). Add an explicit `"indigo-default"` preset entry that points at the new default? No — the existing `"indigo"` preset already exists and is close, just keep both. (Optional: rename label of teal to "Teal (legacy)" — skip unless requested.)

2. **`src/services/api/store.ts`** (lines 47–57)
   Update the six `||` fallback HSL strings to the indigo defaults so any store missing a theme (older mocks, new tenants) renders indigo.

3. **`src/services/api/mockData.ts`** (lines 105–116)
   Update the seeded `appearance` block on the demo store to indigo.

### What this fixes (visible to user)

- All shadcn buttons (`default`/`destructive`/`outline`/etc.) — primary now indigo.
- All popups: `Dialog`, `AlertDialog`, `DropdownMenu`, `Popover`, `Tooltip`, `Sheet`, `Command` — focus rings, primary actions, accent highlights.
- Sonner notifications: progress bar, action button, loading spinner color.
- POS Complete Sale button gradient, cash-chip-strong, payment tile active, sidebar active item, charts.
- All `text-primary`, `bg-primary`, `ring-primary`, `accent` classes everywhere.

## What does NOT change

- The named presets array (teal/indigo/rose/emerald/amber/slate) — users can still pick any of them in Settings.
- Dark mode tokens.
- Component code outside the three files above.

## Verification

1. Hard reload `/` so the bumped LS key takes effect.
2. Open `/settings` → confirm the Appearance section shows the new indigo defaults.
3. Open a Dialog (POS Hold cart, Refund), a DropdownMenu, fire a toast → indigo accents everywhere.
4. Light + Dark + EN/AR sweep across `/pos`, `/admin`, `/dashboard`, `/products`.
5. `npm run build`.

## Out of scope

- Removing the legacy "teal" preset (kept so it remains opt-in).
- Editing every component or shadcn primitive (none needed; tokens cascade).
