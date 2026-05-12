## Goal

Make every popup in the app use the same opening/closing motion: a soft overlay fade plus a spring scale-in on the panel, matching the "scale" model from the reference (`opacity 0→1`, `scale(0.4)→1`, easing `cubic-bezier(0.34, 1.56, 0.64, 1)`). This becomes the project's standard popup motion.

## Scope

In scope (true popups, animated to scale):
- `Dialog` (`src/components/ui/dialog.tsx`)
- `AlertDialog` (`src/components/ui/alert-dialog.tsx`)
- `Popover` (`src/components/ui/popover.tsx`)
- `HoverCard` (`src/components/ui/hover-card.tsx`)
- `Tooltip` (`src/components/ui/tooltip.tsx`) — uses a slightly tighter scale (0.85→1) so it doesn't feel cartoonish at small sizes
- `DropdownMenu` content + sub-content (`src/components/ui/dropdown-menu.tsx`)
- `ContextMenu` content + sub-content (`src/components/ui/context-menu.tsx`)
- `Menubar` content + sub-content (`src/components/ui/menubar.tsx`)
- `Select` content (`src/components/ui/select.tsx`)
- `Command` dialog inherits from `Dialog`, no extra change

Out of scope (intentionally keep their existing motion because they are drawers/panels, not popups):
- `Sheet` — keeps directional slide
- `Drawer` (vaul) — keeps bottom slide
- `Toast` / `Sonner` — keep their slide-and-fade

If you'd like sheets/drawers/toasts to also adopt the spring scale, say so and I'll extend.

## Motion spec (single source of truth)

Defined once in `tailwind.config.ts` + `src/index.css`, then referenced from every primitive:

- Overlay: `opacity 0 → 1` over 200 ms ease-out (close: 150 ms ease-in)
- Panel open:
  - `opacity: 0 → 1` over 200 ms ease-out
  - `transform: scale(0.4) → scale(1)` over 320 ms `cubic-bezier(0.34, 1.56, 0.64, 1)` (spring overshoot)
- Panel close:
  - `opacity: 1 → 0` over 150 ms ease-in
  - `transform: scale(1) → scale(0.96)` over 150 ms ease-in (no overshoot on close, feels snappier)
- Optional staggered inner content for `Dialog` / `AlertDialog` only: direct children fade + 6px translateY in, with 40 / 80 / 140 ms delays. Implemented in `index.css` via a `data-[state=open]` attribute selector on `DialogContent`, with `motion-reduce:` reset.
- All motion gated by `motion-reduce:transition-none motion-reduce:animate-none` so users with reduced-motion get an instant open/close.

## Tailwind / CSS additions

In `tailwind.config.ts`:
- Add keyframes `pop-in` and `pop-out` matching the spec above.
- Add animations `pop-in` / `pop-out`.
- Add custom timing function token `ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1)`.

In `src/index.css`:
- Add a small layer with the staggered children rule scoped to `[data-popup-stagger][data-state="open"] > *`.

## Per-component changes (className-only edits to existing primitives)

For each listed primitive, replace the current `data-[state=open]:animate-in ...` / `data-[state=closed]:animate-out ...` className strings on the *content* element with:

```
data-[state=open]:animate-pop-in
data-[state=closed]:animate-pop-out
origin-center
motion-reduce:animate-none motion-reduce:transition-none
```

For side-anchored primitives (`Popover`, `HoverCard`, `Tooltip`, `DropdownMenu*`, `ContextMenu*`, `Menubar*`, `Select`):
- Drop the `slide-in-from-*` directional classes.
- Use side-aware transform origin so the spring still feels anchored to the trigger:
  - `data-[side=top]:origin-bottom`
  - `data-[side=bottom]:origin-top`
  - `data-[side=left]:origin-right rtl:data-[side=left]:origin-left`
  - `data-[side=right]:origin-left rtl:data-[side=right]:origin-right`
- Tooltip uses a softer keyframe variant (`animate-pop-in-sm`) with `scale(0.85) → 1`, no overshoot, 180 ms — added alongside `pop-in` in the Tailwind config.

For `Dialog` and `AlertDialog`:
- Add `data-popup-stagger` attribute on `DialogContent` / `AlertDialogContent` so the index.css rule animates inner children with the staggered delay.

Overlays (`DialogOverlay`, `AlertDialogOverlay`) keep `data-[state=open]:animate-in fade-in-0` / `data-[state=closed]:animate-out fade-out-0` — already correct, just verified.

## RTL/LTR correctness

- Scale + center origin is direction-agnostic.
- For side-anchored popups, `rtl:` variants flip horizontal origins so a popover that opens to the left in LTR (origin right) opens to the right in RTL (origin left), matching how Radix already flips placement.
- No physical `left`/`right` margins are introduced. No `translate-x` directional motion is used, so there is nothing to mirror.

## Accessibility

- All animated elements get `motion-reduce:animate-none motion-reduce:transition-none` so `prefers-reduced-motion: reduce` users see instant open/close.
- No focus, escape, or overlay-click behavior is changed. Radix primitives keep their accessibility contracts.

## Verification

- `npm run build`, `npm run lint`, `npm test`.
- Manual smoke in `/pos`:
  - Open Held Carts dialog, Receipt dialog, Refund dialog, Modifier dialog, Open Session dialog → spring scale.
  - Open the header branch switcher (Popover / DropdownMenu) → scale anchored to trigger.
  - Hover a tooltip → softer scale.
  - Select inputs (e.g., payment method) → scale.
- Toggle Arabic locale and re-test dropdowns/popovers anchored to right-side triggers to confirm origin flip.
- Toggle OS "Reduce motion" and confirm popups appear/disappear without animation.

## Files touched

- `tailwind.config.ts` — keyframes, animations, ease token.
- `src/index.css` — staggered-children rule (scoped, optional layer).
- `src/components/ui/dialog.tsx`
- `src/components/ui/alert-dialog.tsx`
- `src/components/ui/popover.tsx`
- `src/components/ui/hover-card.tsx`
- `src/components/ui/tooltip.tsx`
- `src/components/ui/dropdown-menu.tsx`
- `src/components/ui/context-menu.tsx`
- `src/components/ui/menubar.tsx`
- `src/components/ui/select.tsx`

No feature/business logic changes. Pure presentation.
