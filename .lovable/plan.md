# One Global App Header (Theme-Aware, Page-Contextual)

Replace the current dual chrome (mobile-only `MobileTopBar` + POS-only `PosStatusBar`) with **one** `AppTopBar` rendered by `AppShell` on every tenant route. Built from semantic tokens so it switches with light/dark, with a slot for per-page actions.

## What ships

### 1. New `AppTopBar` (`src/components/layout/AppTopBar.tsx`)
Single header rendered once in `AppShell`, visible on `/`, `/pos`, `/orders`, `/products`, `/settings`, etc.

Layout (LTR/RTL aware, logical props):
```
[ ☰ / sidebar toggle ]  [ Page title · branch ]      [ <PageActions slot> ]   [ 🌐 lang ]  [ 🌓 theme ]  [ 👤 user menu ]
```

Styling:
- `bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/65`
- `border-b border-border`, sticky top, ~56 px tall
- All colors via tokens → light/dark works automatically
- Mobile: hamburger opens sidebar drawer; desktop: collapse/expand sidebar button

### 2. `TopBarSlot` context (`src/app/TopBarSlot.tsx`)
Tiny context any page uses to inject per-page actions without prop-drilling:

```ts
const { setActions } = useTopBarSlot();
useEffect(() => {
  setActions(<MyActions />);
  return () => setActions(null);
}, [...]);
```

`AppTopBar` consumes `actions` and renders them in the right-hand region.

### 3. Wire into `AppShell`
- Always render `<AppTopBar />` above `<main>`, on every route (no `lg:hidden`).
- Wrap tree with `TopBarSlotProvider`.
- Remove the existing `MobileTopBar` component.

### 4. POS becomes a normal page (no second header)
- Delete `<PosStatusBar />` from `PosPage`.
- Move its info into a `PosTopBarActions` mounted via `useTopBarSlot()`:
  - Today sales chip, session sales chip, session-status pill, fullscreen toggle.
- Drop the redundant "Back to dashboard" link (sidebar handles nav).
- Page root stays `flex-1 min-h-0 overflow-hidden flex flex-col pos-canvas`.
- Delete `src/features/pos/components/PosStatusBar.tsx` (no longer used).

### 5. Page title (auto)
`AppTopBar` derives the title from current route via a small map keyed by pathname → translation key (reuses existing `nav.*` keys). No per-page wiring required. Pages can override via the slot if needed.

### 6. Tenant + branch chip
Show "Tenant · Branch" indicator in the topbar's left region after the title, so it's always visible. Sidebar `BranchSwitcher` stays as the primary switching UI.

## Files

**Create**
- `src/components/layout/AppTopBar.tsx`
- `src/app/TopBarSlot.tsx`
- `src/features/pos/components/PosTopBarActions.tsx`

**Edit**
- `src/app/AppShell.tsx` — render `AppTopBar`, wrap with `TopBarSlotProvider`, remove `MobileTopBar`.
- `src/features/pos/PosPage.tsx` — remove `<PosStatusBar />`, mount `<PosTopBarActions />`.

**Delete**
- `src/features/pos/components/PosStatusBar.tsx`

**No change**
- Per-page inline `PageHeader` (the H1 inside the page body) stays — it's the page title block, distinct from the app chrome. Avoids touching 14+ pages.
- Admin shell keeps its own dark header (control-plane brand chrome, decided last pass).

## Theming

Header uses only `bg-background`, `text-foreground`, `text-muted-foreground`, `border-border`, and `hover:bg-muted` — token-driven, switches instantly with the theme toggle. No hardcoded colors.

## Behavior details

- Sidebar toggle is always in the topbar (replaces the floating "show sidebar" tab on desktop and the hamburger on mobile — one control, two breakpoints).
- The bottom-right "POS quick access" FAB stays hidden on `/pos` (already the case).
- On `/pos` the page consumes the remaining viewport (`flex-1 min-h-0`) so the cart still fills the screen — no double scroll.

## Verification

- `npm run lint`, `npm test`.
- Manual: each route in light AND dark, EN AND AR. Confirm exactly one header bar visible everywhere, theme toggle flips it, POS chips appear only on `/pos`.

## Risks

- Removing PosStatusBar drops the shortcut chips and back arrow. Sidebar covers nav; chips can be re-added to PosTopBarActions if requested later.
- Fullscreen toggle becomes a topbar button on `/pos` only — fine.
