# Public menu performance · headless Chromium checks

Paired production-bundle comparison between baseline `51284508` and `5528202b` in real headless Chromium using local synthetic fixtures only (no live site, no real network requests, no extra worktrees). Complements the jsdom call-count profile in [menu.md](menu.md).

## Method

- **Builds**: Both revisions exported via `git archive` into private scratch directories and built with Vite `7.3.8` (`vite build --config menu/vite.config.ts`). Shared `node_modules` (read-only) supplied `@playwright/test 1.62.1`, `@axe-core/playwright 4.14.1`, and `react 18.3.1` on Node `v24.22.1` (note: repository lockfile pins `@playwright/test 1.61.1`; both use Chromium revision `1234`).
  - `51284508`: `index-RvrDTVeF.js` `186.37 kB` (gzip `61.32 kB`), `index-ZT5D4xda.css` `24.05 kB` (gzip `5.66 kB`)
  - `5528202b`: `index-H9vlmlL0.js` `187.54 kB` (gzip `61.77 kB`), `index-ZT5D4xda.css` `24.05 kB` (gzip `5.66 kB`)
- **Browser & isolation**: Shared Chromium `151.0.7922.34` (`PLAYWRIGHT_BROWSERS_PATH=$HOME/.local/state/arabi-pos/work-20261226/browser/pw`), `1` worker, sequential contexts. Ephemeral `127.0.0.1` servers served `dist-menu` plus synthetic `GET /api/v1/public/menu/large-cafe` and `POST .../check`. `page.route` fulfilled `https://cdn.example.test/**` with a local `1x1` PNG and intercepted `https://wa.me/**` (`204`); all other external URLs were aborted and asserted empty.
- **Fixture**: `24` categories × `40` products (`960` items, `14,099` DOM nodes on both builds), bilingual AR/EN names and descriptions, HTTPS image + thumbnail URLs on every item, required single-select modifier group on every 5th item.
- **Pairing**: `1` uncounted warmup pair followed by `3` measured rounds alternating order (`B→C`, `C→B`, `B→C`). Per-action timing wraps the interaction plus two `requestAnimationFrame` ticks, reading CDP `Performance.getMetrics` (`ScriptDuration`) and `PerformanceObserver` (`longtask`). CDP sessions detached before closing each context.

## Paired Chromium results (medians; wall min–max)

| Operation | Viewport | Wall ms (B → C) | Range B | Range C | Script ms (B → C) | Long tasks max / worst ms (B → C) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `mount` (cold) | 390×844 AR | 911.43 → 938.74 | 855–1041 | 765–958 | 228.71 → 201.42 | 5 / 303 → 4 / 326 |
| `scroll_5_cats` | 390×844 AR | 428.38 → 251.83 | 401–477 | 251–392 | 220.29 → 11.30 | 2 / 62 → 0 / 0 |
| `scroll_to_bottom` | 390×844 AR | 103.16 → 41.51 | 92–125 | 39–45 | 52.09 → 2.52 | 1 / 51 → 0 / 0 |
| `desktop_scroll_5_cats` | 1280×800 EN | 586.59 → 320.13 | 519–612 | 295–458 | 293.40 → 12.07 | 4 / 77 → 0 / 0 |
| `mode_toggle` | 390×844 AR | 543.26 → 553.41 | 509–544 | 442–620 | 46.44 → 11.56 | 1 / 69 → 0 / 0 |
| `view_grid_to_list` | 390×844 AR | 580.12 → 579.72 | 545–597 | 446–596 | 41.26 → 16.17 | 1 / 309 → 1 / 349 |
| `view_list_to_grid` | 390×844 AR | 580.12 → 613.10 | 579–663 | 514–679 | 44.65 → 9.76 | 1 / 327 → 1 / 403 |
| `desktop_dark_toggle` | 1280×800 EN | 736.17 → 633.82 | 655–794 | 537–780 | 86.07 → 16.36 | 1 / 153 → 1 / 151 |
| `picker_open` | 390×844 AR | 263.63 → 213.74 | 230–280 | 213–229 | 41.56 → 11.83 | 1 / 160 → 1 / 124 |
| `picker_select_option` | 390×844 AR | 68.79 → 98.26 | 65–101 | 67–98 | 5.70 → 5.16 | 0 / 0 → 0 / 0 |
| `picker_add_to_basket` | 390×844 AR | 240.54 → 177.76 | 211–292 | 163–209 | 45.02 → 6.60 | 1 / 187 → 1 / 107 |
| `basket_open` | 390×844 AR | 245.92 → 179.13 | 228–246 | 163–313 | 57.45 → 11.86 | 1 / 148 → 1 / 191 |
| `basket_step_qty` | 390×844 AR | 162.69 → 96.13 | 130–179 | 80–96 | 54.29 → 9.50 | 1 / 84 → 0 / 0 |
| `cat_picker_open` | 390×844 AR | 230.19 → 193.34 | 198–253 | 169–215 | 45.20 → 14.88 | 1 / 154 → 1 / 113 |
| `cat_picker_filter` (`"قسم 1"`) | 390×844 AR | 85.85 → 69.53 | 75–94 | 66–80 | 1.92 → 2.16 | 0 / 0 → 0 / 0 |
| `cat_picker_jump` (`قسم 12`) | 390×844 AR | 302.15 → 257.23 | 296–308 | 230–275 | 53.62 → 8.44 | 1 / 167 → 1 / 92 |
| `ar_search_cold_digits` (`"حمص 12"`) | 320×740 AR | 102.53 → 102.86 | 93–160 | 87–134 | 104.07 → 36.22 | 1 / 53 → 0 / 0 |
| `ar_search_cat` (`"ساخنة"`) | 320×740 AR | 61.14 → 45.51 | 60–74 | 42–49 | 16.47 → 10.39 | 0 / 0 → 0 / 0 |
| `ar_search_zero` (`"قهوه"`) | 320×740 AR | 43.55 → 40.71 | 41–45 | 29–45 | 5.18 → 2.59 | 0 / 0 → 0 / 0 |
| `ar_search_clear` (0 → 960) | 320×740 AR | 662.35 → 631.40 | 564–761 | 494–747 | 218.04 → 152.65 | 3 / 598 → 2 / 641 |
| `en_search_cold_card` (`"card"`) | 320×740 EN | 91.74 → 90.04 | 91–102 | 84–95 | 83.52 → 34.01 | 1 / 51 → 0 / 0 |
| `en_search_broad_c` (`"c"`) | 320×740 EN | 569.73 → 530.44 | 517–685 | 447–532 | 173.69 → 154.51 | 2 / 545 → 2 / 448 |
| `en_search_cardamom` (`"cardamom"`) | 320×740 EN | 77.94 → 78.84 | 74–95 | 63–88 | 32.36 → 21.68 | 0 / 0 → 0 / 0 |
| `en_search_cross_miss` (`"hot tea"`) | 320×740 EN | 30.43 → 29.77 | 30–46 | 29–30 | 4.88 → 1.16 | 0 / 0 → 0 / 0 |
| `en_search_clear` (0 → 960) | 320×740 EN | 481.84 → 428.23 | 462–502 | 379–428 | 168.27 → 124.06 | 1 / 389 → 2 / 354 |

### Key real-browser takeaways vs jsdom

- **Confirmed wins**: JS `ScriptDuration` dropped 83–96% on scrolling (`scroll_5_cats`, `desktop_scroll_5_cats`, `scroll_to_bottom`) and basket/picker/navigation updates (`picker_add_to_basket`, `basket_open`, `basket_step_qty`, `cat_picker_jump`), eliminating long tasks during category scrolling, service-mode toggle, basket stepping, and cold first search (`ar_search_cold_digits`, `en_search_cold_card`).
- **Remaining DOM/paint cost (not visible in jsdom)**: Because all `960` tiles (`14,099` nodes) intentionally stay in the DOM, browser style/layout/paint and DOM remount dominate wall time on `mode_toggle` (~`553 ms`), `view_grid_to_list` / `view_list_to_grid` (`580–613 ms`, `349–403 ms` long tasks), `desktop_dark_toggle` (`634 ms`), broad search (`530 ms`), and clearing search back to `960` items (`428–631 ms`). `picker_select_option` stayed flat in JS (`5.70` vs `5.16 ms`, `0` long tasks); the `69 → 98 ms` wall swing reflects frame quantization across `3` runs.

## Functional, navigation, and accessibility parity

Checked identically on both `51284508` and `5528202b`:

- **Runtime errors / isolation**: `0` console errors, `0` page errors, `0` unmocked external requests, `0` failed requests (`>= 400`).
- **Horizontal overflow**: `0 px` at `320×740`, `390×844`, and `1280×800` in both AR (`rtl`) and EN (`ltr`), including active search results on `320×740`.
- **Narrow `320×740` touch search (AR & EN)**: Tapping `.search label svg` focuses the search input; `Tab` focuses Clear; tapping Clear empties the query and returns focus to the input.
- **Arabic/English search semantics**: `"حمص 12"` matches `"حمّص ١٢"` (`1` item); `"ساخنة"` matches category `0` (`40` items); `"قهوه"` returns `0` matches; cross-field `"hot tea"` returns `0` matches; clearing restores `960` items.
- **Navigation**:
  - Category anchor click (`#group-cat-3`): sticky bar bottom `60 px`, heading top `68 px`, `aria-current="location"` updated.
  - Category picker sheet: `Escape` closes cleanly; selecting `قسم 15` scrolls heading to `68 px` (clearing the `60 px` sticky bar), focuses `#group-heading-cat-15`, and updates `aria-current="location"`.
  - Back-to-top button: scrolls to `y=0` and focuses the selected service-mode button (`استلام`).
- **Picker, basket, refresh, and 30-line limit**:
  - Selecting required modifier (`شوفان`) on `Cardamom coffee` (qty `2`) displays `مراجعة الطلب (2)‏21.50 ₪` and opens an intercepted `https://wa.me/...` URL (`732` chars) containing `قهوة بالهيل` after `POST .../check`.
  - Priming search cache for `"شاي"` (`1` match), then returning renamed `prod-0` (`نعناع طازج`, `9.50`, `mint-thumb.webp`) from `/check`, immediately invalidated the old match (`0` for `"شاي"`, `1` for `"نعناع"` with updated price and thumbnail `src`).
  - Seeding `30` lines in `sessionStorage` (`request.large-cafe`): clicking item `35` opened `Your request`; removing `1` line (to `29`) and clicking item `35` opened the `Item 35` picker.
- **Accessibility (`@axe-core/playwright`, WCAG 2.0/2.1 A/AA & 2.2 AA)**: `0` violations on all `12` tested views/states on both builds (`24/24` scans clean):
  - `320×740` AR default, search results, empty search; `320×740` EN default
  - `390×844` AR light, dark, category picker sheet, item picker sheet, basket sheet; `390×844` EN light
  - `1280×800` AR light, EN light

## Notes and caveats

- **Harness notes**: Earlier combined runs hit a Playwright `1.62.1` `_CRSession._onMessage` assertion error when closing contexts with active CDP sessions and a brief host `fork/exec /usr/bin/bash: resource temporarily unavailable` limit. Detaching CDP sessions before closing contexts and splitting the benchmark (`PHASE=bench`) and functional/axe (`PHASE=func`) passes ran cleanly without retries.
- **Not covered**: Physical mobile touch/inertial scrolling, real decoded high-resolution product photos, live API latency/TLS, and Safari/Firefox engines.
