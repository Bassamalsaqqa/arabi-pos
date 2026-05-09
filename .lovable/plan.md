Plan:

1. Keep the fix centralized
   - Only touch shared UI/global files, not `/admin/tenants` page code unless inspection reveals a real width bug.
   - Target the root cause: Radix Select uses `react-remove-scroll`, which injects `body[data-scroll-locked]` styles and a `--removed-body-scroll-bar-size` value when a menu opens.

2. Replace the current scroll-lock override with the established Radix-safe pattern
   - Update `src/index.css` to use a higher-specificity selector, because Radix injects an equally-specific `body[data-scroll-locked]` rule later in the document.
   - Add the missing best-practice override:
     - `--removed-body-scroll-bar-size: 0 !important;`
   - Preserve stable viewport behavior with:
     - `scrollbar-gutter: stable;`
     - `overflow-y: scroll !important;` while locked, instead of `overflow: visible !important`, which is too broad and can fight the lock.
   - Neutralize physical and logical compensation margins/paddings so RTL does not get a right/left “swivel”.

3. Audit Select/Dropdown primitives after the CSS fix
   - Confirm `src/components/ui/select.tsx` still passes `dir` centrally and uses logical alignment.
   - Confirm `src/components/ui/dropdown-menu.tsx` still uses logical classes and inherited/document direction.
   - Avoid redesigning the controls or changing workflows.

4. Verify in browser on `/admin/tenants`
   - Open both tenant filter selects in Arabic RTL.
   - Check computed body styles while the menu is open, specifically:
     - no body margin-right/margin-left compensation
     - `--removed-body-scroll-bar-size` is `0`
     - the app/header/main bounding rect does not move between closed and open states
   - Re-check English LTR quickly to ensure no regression.

5. Run requested verification
   - `npm run build`
   - `npm run lint`
   - `npm test`
   - `rg -n "pl-|pr-|ml-|mr-|left-|right-" src/components/ui/select.tsx src/components/ui/dropdown-menu.tsx src/features/admin`

Expected changed files:
- `src/index.css`
- Only `src/components/ui/select.tsx` or `src/components/ui/dropdown-menu.tsx` if the audit finds a central primitive issue beyond the scroll-lock CSS.