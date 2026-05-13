# Day Mode Continuation — Sweep Remaining Surfaces

The new indigo/slate light palette is in place, but a few areas hardcode the old green/warm values instead of consuming tokens. They look out of place in light mode. This pass aligns them and double-checks token-driven surfaces.

## Targets

### 1. Admin "control plane" header (light + dark)
Files: `src/features/admin/AdminShell.tsx` (line 45), `src/features/admin/AdminLoginPage.tsx` (line 41).

Both render a hardcoded gradient with a green tail: `linear-gradient(135deg, hsl(220 32% 11%), hsl(220 30% 14%), hsl(158 40% 16%))`. Replace the green stop with indigo so the bar harmonizes with the new brand:

```
linear-gradient(135deg, hsl(222 30% 10%) 0%, hsl(225 32% 14%) 45%, hsl(234 55% 22%) 100%)
```

Same value in both files (single-line edit each).

### 2. LangSwitch pill colors
File: `src/components/LangSwitch.css` (lines 13–18).

Currently EN = blue `#2B5BA0`, AR = green `#0E7C66`. Re-tone to the new palette while keeping the two sides visually distinct:

- `--container-en-bg: #4F5BD5`     (indigo)
- `--container-ar-bg: #7C5CD3`     (violet companion)
- `--circle-en-bg: linear-gradient(160deg, #F4F5FF 0%, #D4D8FA 100%)`
- `--circle-ar-bg: linear-gradient(160deg, #F8F4FF 0%, #DCD0FA 100%)`

Keeps the same playful checkbox-driven slider, just rebranded. Sun/Moon switch stays as-is (it represents sun vs moon, not brand).

### 3. Admin amber callout boxes
Files: `src/features/admin/AdminPlansPage.tsx` (line 39), `src/features/admin/AdminDashboardPage.tsx` (lines 288, 377).

They use raw Tailwind palette: `border-amber-300/40 bg-amber-100/40 dark:bg-amber-500/10` + `text-amber-700 dark:text-amber-400`. Replace with token-based equivalents:

```
className="... rounded-xl border border-[hsl(var(--warning)/0.35)] bg-[hsl(var(--warning-soft))] text-[hsl(var(--warning-foreground))] ..."
icon className: "text-[hsl(var(--warning))]"
```

Three small swaps. They will inherit the day/night palette.

### 4. Verify the rest is already token-driven (no edit needed)
Confirmed during exploration that these consume design tokens and update automatically with the new light theme:
- `Button` variants (`default`, `destructive`, `outline`, `secondary`, `ghost`, `link`)
- All shadcn primitives: `Dialog`, `AlertDialog`, `DropdownMenu`, `Popover`, `Tooltip`, `Sheet`, `Sonner` toaster, `Toast`, `Table`
- `AdminBits` status pills/dots (already use `hsl(var(--success))` etc.)
- `pos-action-primary`, `cash-chip`, `pay-tile`, `card-surface`, sidebar — all picked up the new palette in the previous pass

So no changes there.

## Files edited (4)

- `src/features/admin/AdminShell.tsx` — recolor header gradient
- `src/features/admin/AdminLoginPage.tsx` — recolor login gradient (same)
- `src/components/LangSwitch.css` — repaint EN/AR pills
- `src/features/admin/AdminPlansPage.tsx` + `src/features/admin/AdminDashboardPage.tsx` — token-ify the amber callouts

## Verification

1. Visit `/admin`, `/admin/login`, `/pos`, `/login`, `/dashboard`, `/products` in both light and dark modes.
2. Open a Dialog (e.g. Hold cart, refund), a DropdownMenu (header user menu), and trigger a toast — confirm they read with the new indigo accents.
3. Toggle EN ⇄ AR via LangSwitch — pills should be indigo/violet, not blue/green.
4. `npm run build`.

## Out of scope

- Dark mode token tweaks (dark stays as before).
- Sun/Moon switch color theming (intentionally iconic).
- Any layout/spacing/typography changes.
