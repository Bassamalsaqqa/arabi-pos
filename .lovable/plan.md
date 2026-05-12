# Plan: Global Toast Restyle (reference-matched)

Adopt the visual + motion language from the attached reference and apply it across every toast in the app. Sonner stays the primary path; the legacy `@/hooks/use-toast` + `components/ui/toast.tsx` stack gets the same treatment so any remaining call sites match.

## Visual spec (token-driven)

Card
- bg `--surface`, 1px `--border`, radius `0.75rem`
- shadow: `0 8px 32px hsl(var(--shadow)/.4), 0 2px 8px hsl(0 0% 0%/.2)`
- backdrop-blur `12px`, padding `1rem 1.25rem`, gap `0.65rem`
- min-width 320, max-width 420

Anatomy
- Leading icon tile: 2rem square, radius 0.5rem, `background: hsl(var(--status)/0.12)`, `color: hsl(var(--status))`
- Content: title 0.78rem/600 `--foreground`, message 0.68rem/400 `--muted-foreground`, line-height 1.3/1.4
- Optional action button: gradient `linear-gradient(135deg, hsl(var(--primary)), hsl(var(--accent)))`, white text, 0.4rem radius, 0.35rem×0.85rem, hover opacity 0.85, active scale 0.95
- Close button: ghost icon, hover `--muted/.5`
- Optional progress bar: 3px bottom strip, `scaleX 1→0` over duration, color = status

Status accent (top border 2px)
- success `--success` (#10B981 fallback), error `--destructive`, warning `--warning`, info `--primary`, default no border
- Status color also drives the icon tile + progress bar

Icons
- lucide: CheckCircle2, AlertTriangle, XCircle, Info, Loader2 (spin) for loading

Motion
- Enter: `slide-in` from `inset-end` (RTL-safe via logical `translateX`), 450ms `cubic-bezier(0.22, 1, 0.36, 1)`, subtle scale 0.95→1
- Exit: opacity + slight translate, 300ms `cubic-bezier(0.55, 0, 1, 0.45)`
- All animations gated by `motion-reduce:animate-none`

Theming
- All colors via existing semantic HSL tokens. Add `--success` and `--warning` tokens if missing in `src/index.css` (light + dark).
- No hardcoded hex in components; reference hex only as fallback comment.

RTL
- Container positioned with logical insets (`inset-inline-end`); slide motion uses `translateX(100%)` in LTR and is mirrored automatically by Sonner's `dir` prop bound to current `<html dir>`. Pass `dir` through from `I18nProvider` if not already.

## Files to change

1. `src/index.css`
   - Add `--success`, `--warning` HSL tokens (light/dark) if missing
   - Add `@keyframes toast-slide-in`, `toast-exit`, `toast-progress` and `.toast-card`/`.toast-icon`/`.toast-action` utility classes scoped to `[data-sonner-toast]` and `.app-toast`

2. `src/components/ui/sonner.tsx`
   - Pass `dir` from `useI18n()` (or `document.documentElement.dir`)
   - `position="top-right"` (flips in RTL automatically), `expand`, `richColors={false}`, `closeButton`
   - Map `classNames` to the new tokens: `toast`, `title`, `description`, `actionButton`, `cancelButton`, `closeButton`, `icon`, `success/error/warning/info/loading` variants applying the top-border + icon-tile color
   - Provide custom `icons` prop using lucide icons inside a `.toast-icon` tile

3. `src/components/ui/toast.tsx` (legacy stack — keep API)
   - Update `toastVariants` to match the same card spec, status borders, icon tile slot
   - Update `ToastAction` to gradient style
   - Update `ToastViewport` position to `top-right` with logical insets, max-width
   - Update enter/exit animations to the new keyframes

4. `src/components/ui/toaster.tsx`
   - Render an icon tile based on `variant` (default/success/error/warning/info) using lucide icons; preserve existing `title/description/action` slots

5. `tailwind.config.ts`
   - Register `toast-slide-in`, `toast-exit`, `toast-progress` animations (so utility classes are available without arbitrary values)
   - Register `success`, `warning` colors mapped to the new CSS vars

6. `src/i18n/I18nProvider.tsx` (only if `dir` is not already exposed)
   - Export `dir` so `<Toaster dir>` can consume it

No changes to call sites — all existing `toast.success(...)`, `toast.error(...)`, `toast(...)` calls just look better.

## Verification

- `npm run build`, `npm run lint`, `npm test`
- Manual smoke in `/pos`: trigger held-cart save (success), refund failure (error), session warnings (warning), info on idle
- Toggle Arabic locale → confirm position flips to top-left and slide direction mirrors
- Toggle dark/light → confirm contrast and shadow on both
- OS reduced motion → confirm enter/exit animations are disabled but visibility still toggles

## Out of scope

- No changes to non-toast popups (Dialog/Popover/etc. — those already use the scale model from the previous pass)
- No new toast types or call-site refactors
- No removal of the legacy `useToast` hook (kept for back-compat)
