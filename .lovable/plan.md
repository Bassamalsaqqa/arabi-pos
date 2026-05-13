# Day Mode Redesign — Cool Slate + Indigo

Refresh the light theme into a modern, eye-pleasing palette inspired by Linear/Vercel: cool slate surfaces, deep indigo primary, refined neutral borders. Dark mode stays exactly as it is.

## Goals

- Replace the warm cream/green light theme with a calm slate base + indigo brand.
- Keep all token names the same so every component picks up the change automatically — no per-component edits.
- Preserve semantic colors (success/warning/destructive/info) but retune for the new base.
- Update light-mode-only gradients/strips so the canvas, sidebar, and POS panels feel cohesive.

## New light tokens (HSL)

Surfaces (cool slate, near-white):
- `--background: 220 25% 98%`
- `--card / --popover: 0 0% 100%`
- `--surface-soft: 220 24% 96%`
- `--surface-raised: 0 0% 100%`
- `--surface-sunken: 220 22% 94%`

Brand (deep indigo with a softer glow):
- `--primary: 234 70% 56%`            (indigo-500/600 zone)
- `--primary-foreground: 220 25% 99%`
- `--primary-soft: 234 90% 95%`
- `--primary-glow: 234 80% 66%`
- `--ring: 234 70% 56%`

Neutrals & accents:
- `--secondary: 220 22% 94%` / `--secondary-foreground: 222 30% 18%`
- `--muted: 220 22% 95%` / `--muted-foreground: 220 12% 44%`
- `--accent: 262 70% 60%`             (violet companion to indigo)
- `--accent-foreground: 0 0% 100%`
- `--accent-soft: 262 80% 96%`
- `--foreground: 222 30% 14%`

Semantic (slightly cooler tuning):
- `--success: 160 60% 36%` / soft `160 50% 94%`
- `--warning: 36 92% 50%` / soft `36 90% 94%`  (kept warm for contrast)
- `--info: 212 80% 50%` / soft `212 80% 95%`
- `--destructive: 358 72% 52%` / soft `358 80% 96%`

Borders/inputs:
- `--border: 220 18% 90%`
- `--border-strong: 220 16% 82%`
- `--input: 220 18% 90%`

Sidebar (light):
- `--sidebar-background: 0 0% 100%`
- `--sidebar-foreground: 222 30% 18%`
- `--sidebar-muted-foreground: 220 12% 48%`
- `--sidebar-active-background: 234 80% 96%`
- `--sidebar-active-foreground: 234 70% 40%`
- `--sidebar-primary: 234 70% 56%`
- `--sidebar-accent: 220 24% 96%`
- `--sidebar-border: 220 18% 92%`

Gradients & shadows:
- `--gradient-primary: linear-gradient(135deg, hsl(234 70% 52%), hsl(234 80% 64%))`
- `--gradient-accent: linear-gradient(135deg, hsl(262 70% 60%), hsl(234 80% 64%))`
- `--gradient-surface: linear-gradient(180deg, #fff, hsl(220 24% 97%))`
- `--gradient-canvas`: two soft radial washes using indigo-soft and violet-soft over `--background`.
- Shadows retuned with cool slate base: `hsl(222 30% 14% / …)` instead of warm 220/28.
- `--shadow-glow` uses indigo: `0 16px 40px -16px hsl(234 70% 56% / 0.40)`.

## Component-class touch-ups (light mode only)

- `.pos-canvas` (light branch): swap warm green/amber radials for indigo/violet washes.
- `.pos-status-strip`: stays dark — no change needed.
- `.pos-total-panel`: change light gradient to `linear-gradient(160deg, hsl(222 30% 14%), hsl(234 60% 30%))` so it reads as an indigo-toned dark panel instead of green.
- `.cash-chip-strong`, `.pos-action-primary`: already use `--gradient-primary`, so they auto-update.
- `.pay-tile-active` (light): already uses `--primary-soft` / `--primary` — auto-updates.

## What does NOT change

- Dark mode (`.dark { … }`) tokens, gradients, and shadow recipes — untouched.
- Tailwind config (token names already abstract over color values).
- Any component file. No `.tsx` edits required.
- LangSwitch, SunMoon switch, and toast styling — all consume tokens.

## Files to edit

- `src/index.css` — `:root` block (lines ~9–93) and the light-mode branch of `.pos-canvas` (lines ~298–303). Single file change.

## Verification

1. Toggle light/dark via the global switch on `/pos`, `/login`, `/admin`, dashboard, products, settings, sidebar.
2. Spot-check: cart "Complete Sale" button, payment tiles, status pills, sidebar active state, primary buttons, focus rings, charts, toast accents.
3. Confirm Arabic (RTL) and English (LTR) both look correct.
4. Run `npm run build`.

## Out of scope

- Dark mode tweaks.
- Typography, spacing, or layout changes.
- Per-feature visual redesigns (cards, dialogs, etc.) beyond what tokens flow into.
