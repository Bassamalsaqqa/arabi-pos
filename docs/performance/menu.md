# Public menu performance · synthetic large-catalog checks

Measured against baseline `51284508` with local synthetic data only (no live API,
no browser emulation, single Vitest worker `--maxWorkers=1` in jsdom).

## Bottlenecks found in `menu/src/App.tsx`

1. **Unindexed search on every keystroke**: `Storefront` and `CategoryPickerSheet`
   allocated field arrays and called `searchKey()` (digit normalization, trim,
   lowercase, two regex passes) on category and product fields for every product on
   every keystroke (`5,761` calls on a non-matching query across 960 items; `49` calls
   per category-picker filter keystroke across 24 categories).
2. **Repeated media URL parsing**: `safeHttpsUrl()` (which calls `new URL(...)`)
   ran for `hasAnyImage`, `item.imageUrl`, and `item.thumbnailUrl` on every render of
   every category and tile (`3,890` calls on initial mount, `9,725` across 5
   scroll-spy category crossings).
3. **Full-catalog re-renders on unrelated interactions**: `words(locale, currency)`,
   `handleSelectProduct`, `CategorySection`, and `ProductTile` were unmemoized, and
   `qtyByProduct` was passed flat across the catalog. Scrolling across categories,
   toggling service mode, toggling grid/list, opening the item/category picker, or
   adding one item re-rendered all 960 tiles and reformatted every price.
4. **Duplicate initial render & non-passive scroll listener**: `activeCategory`
   started `undefined` and updated inside `useEffect`, causing a second full-catalog
   render on mount. The `window` `scroll` listener was attached without `{ passive: true }`.

## Changes made (scoped to `menu/src/App.tsx`)

- **Precomputed catalog index** (`indexCatalog`, memoized on `menu.categories`):
  validates each product's `imageUrl` and `thumbnailUrl` once, computes `hasAnyImage`
  per category once, and builds `productToCategory` in one pass.
- **Lazy search index** (`WeakMap` keyed on category/product object references):
  computes normalized `\0`-joined search strings only when a user performs a search
  (zero `searchKey()` work on mount or opening the category picker). Reuses exact
  `searchKey()` rules and per-field boundaries (`"hot tea"` does not match category
  `"Hot"` + item `"Tea"`). Because `refresh()` replaces `menu.categories` with fresh
  objects, `WeakMap` lookups never serve stale data and old catalogs are GC'd.
- **Memoized rendering boundaries**: memoized `language` (`words`), stabilized
  `handleSelectProduct` using the basket limit flag, wrapped `CategorySection` and
  `ProductTile` in `React.memo`, and grouped basket quantities into
  `qtyByCategory` with a shared `EMPTY_QTY` fallback for unaffected categories.
- **Scroll & initial highlight**: initialized `activeCategory` to
  `menu.categories[0]?.key`, guarded `filtered[index]` access in `syncCategory`, and
  registered the `scroll` listener with `{ passive: true }`.

## Paired before/after evidence (24 categories × 40 products = 960 items)

Run back-to-back on the same synthetic fixture (bilingual names/descriptions,
HTTPS image + thumbnail URLs on all 960 items, modifiers on every 5th item) using
React `<Profiler>` and spies on `searchKey`, `safeHttpsUrl`, and `formatMenuNumber`.
Wall-clock timings are medians across 3 runs where applicable (`mount` uses fresh
catalog objects each run). Because the shared Linux worker showed CPU variance
across runs, deterministic call counts and React commit durations are the primary
evidence.

| Operation | Baseline wall ms | Candidate wall ms | Baseline React ms | Candidate React ms | `searchKey` (B → C) | `safeHttpsUrl` (B → C) | `formatMenuNumber` (B → C) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `mount` (cold objects) | 1211.20 | 1189.29 | 996.17 | 961.22 | 1 → 0 | 3890 → 1922 | 1920 → 960 |
| `search_first_cold` (`"card"`) | 118.69 | 112.45 | 39.41 | 17.97 | 5347 → 3889 | 325 → 1 | 138 → 0 |
| `search_en_broad_c` (`"c"`) | 249.14 | 20.40 | 224.24 | 3.07 | 961 → 1 | 1969 → 1 | 960 → 0 |
| `search_en_coffee` (`"cardamom"`) | 89.54 | 100.22 | 31.65 | 8.09 | 5347 → 1 | 325 → 1 | 138 → 0 |
| `search_ar_coffee` (`"قهوه"`, 0 matches) | 76.18 | 76.17 | 9.34 | 3.60 | 5761 → 1 | 1 → 1 | 0 → 0 |
| `search_no_match` (`"zzzzzz"`, 0 matches) | 96.83 | 88.60 | 12.46 | 3.06 | 5761 → 1 | 1 → 1 | 0 → 0 |
| `search_clear_to_full` (`""`) | 914.04 | 570.92 | 828.80 | 510.14 | 1 → 0 | 1969 → 1 | 960 → 822 |
| `scroll_5_categories` | 1914.18 | 13.70 | 1845.79 | 8.10 | 0 → 0 | 9725 → 5 | 4800 → 0 |
| `mode_toggle` | 362.69 | 2.46 | 347.24 | 1.66 | 0 → 0 | 1945 → 1 | 960 → 0 |
| `view_grid_to_list` | 346.97 | 36.01 | 310.03 | 12.53 | 0 → 0 | 1969 → 1 | 960 → 0 |
| `picker_open` | 344.03 | 20.35 | 330.49 | 18.00 | 0 → 0 | 1947 → 3 | 963 → 3 |
| `picker_select_option` | 113.86 | 59.50 | 2.28 | 3.16 | 0 → 0 | 2 → 2 | 3 → 3 |
| `picker_add_to_basket` | 447.96 | 9.96 | 423.05 | 6.46 | 0 → 0 | 1945 → 1 | 961 → 2 |
| `cat_picker_open` | 276.57 | 20.64 | 265.93 | 15.54 | 1 → 0 | 1945 → 1 | 961 → 1 |
| `cat_picker_filter` (`"قسم 1"`) | 3.98 | 2.89 | 1.88 | 1.45 | 49 → 1 | 0 → 0 | 0 → 0 |

Notes:
- Initial DOM footprint stays intentionally unchanged (`14,165` nodes, `960` tiles) so
  category anchor jumps (`#group-{key}`), browser find-in-page, screen-reader
  landmarks, and `scrollPaddingTop` tracking remain exact without speculative
  virtualization or `content-visibility` layout-shift risk.
- The single remaining `safeHttpsUrl` call per `Storefront` render (e.g., `5` in
  `scroll_5_categories`, `1` in `mode_toggle`) is `Logo` checking `menu.store.logoUrl`
  (`undefined` in this fixture).

## Verification

- Verified locally with a single Vitest worker:
  `npx vitest run --maxWorkers=1 src/test/menu-basket.test.ts src/test/menu-request.test.ts src/test/menu-search.test.tsx src/test/menu-settings.test.ts src/test/menu-studio.test.tsx src/test/menu-large-catalog.test.tsx`
- Verified `npm run typecheck`, `npm run lint`, and `npm run build:menu`.
- The integrated Chromium run passed all cases in `e2e/menu.spec.ts`, including QR simulation, service choices, language changes, the basket limit and stale data. Physical touch and scrolling remain unverified. No deployment was performed.
