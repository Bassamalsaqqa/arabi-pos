# Responsiveness follow-up

Local candidate based on the [merged Studio audit](https://github.com/Bassamalsaqqa/arabi-pos/commit/512845080d962f8e32849135f7fc3167cedfc986). The practice release and commercial restrictions are unchanged.

| Operation | Before | Candidate | Scope |
| --- | ---: | ---: | --- |
| Dashboard alerts, SQL queries | 26 | 2 | Same five alerts |
| Dashboard alerts, uncompressed response | 3,652 B | 1,230 B | Other dashboard requests unchanged |
| Stock count, filtering time | 20.13 ms | 1.66 ms | Median for seven edits and ten selections |
| [Till search](till.md), last digit in either language | 192 | 3 | Index reads |
| [Stock checks](till.md), two scans on a long ticket | 74,112 | 384 | Line visits |
| [MySQL catalog](catalog-api.md), one SKU | 32.38 ms | 4.70 ms | Controller median, dense modifiers |
| [Menu](menu.md), five category crossings | 4,800 | 0 | Price formatting calls on 960 tiles |

These are individual operations. The results do not establish an 80% improvement in startup, checkout or the app overall. The active-only comparison showed slightly slower full reads and slower sparse searches. Earlier full reads also had large outliers. Repeat them on a quiet host and track the [earlier five-second search](../STUDIO_SERVER_PROFILE.md) on representative tills. Do not infer a cause from shared-worker stalls.

## Dashboard

The dashboard keeps the daily figures and exception inbox independent so a failed alerts request can be retried while sales remain visible. The new [API](../API_CONTRACT.md) must be available before installing the new dashboard. The dashboard change leaves full reports, exports and accounting logic unchanged. The subsequent [range report optimization](../NEXT_SESSION.md#range-report-timing--2027-01-01) reduced the annual MySQL median by 13.8% on the synthetic fixture without cross-boundary voids.

Reproduce in Laravel on in-memory SQLite using the fixture in ReportApiTest's `test_exception_inbox_is_store_scoped_and_uses_persisted_sources`. After creating the five issues, set the owner token and enable query logging. Alternate the order of two authenticated GETs for the same store day, `reports/range?from=DAY&to=DAY` and `reports/exceptions?date=DAY`. Clear the query log before each GET. Measure elapsed time with hrtime, logged query count and response body length, excluding assertions. Compare the full report’s exceptions with the second response. Discard three warmup pairs. For 21 pairs the median / p95 (ranks 11 and 20) were 13.99 / 21.21 ms and 4.48 / 6.96 ms respectively. This measures an in-process test client with reused authentication. Network and browser work are excluded.

## Cycle count

On Node 24.22.1 use 1,010 rows numbered 0–1009 with names `Black Tea i` and `شَاي أسود i`, SKU `T-i` and barcode 4012000 + i. Exclude multiples of ten from tracking. Enter the seven successive prefixes of `شاي اسود` excluding the trailing-space edit, then toggle ten selections. Compare the old filter per render with building normalized keys once, filtering on text changes and reusing results on toggles. Include initial indexing. Each step matched 909 products. Measure only filtering and normalization with performance.now, alternating order for four warmup and 31 measured pairs. Median / p95 (ranks 16 and 30) were 20.13 / 35.93 ms and 1.66 / 3.15 ms per sequence. This excludes rendering and checkbox lookup. The dialog test covers Arabic, English, numerals, SKU and retained selection.

## Release follow-up

The [merchant login](login.md) keeps all three credentials and separates password help from administration. During [direct navigation](navigation.md), the dashboard and reports fetch only matching page code while session recovery runs. Business data still waits for authorization. With simulated delays, the first report request started about 164–176 ms earlier. The [second modifier comparison](catalog-tuning.md) reduced the 101-match overhead on both fixtures. The initial controller numbers above precede this refinement.

## Initial local verification

The first reviewed runtime was `cd9c82f59b346700a49aee7116ef696fe2962f32`. A separate local branch holds this work. The hosted checks for PR #6 apply to the merged base only.

- TypeScript, ESLint, Pint and both production builds passed. The frontend run passed 1,302 Vitest and 65 Node tests before menu integration. All 18 menu cases passed separately after integration. These counts overlap.
- Final backend passed 585 SQLite, 585 MySQL and 74 additional MySQL concurrency cases on disposable databases. SQLite skipped the 74 MySQL-only cases.
- Chromium with automatic retries disabled passed 71 of 72 targeted cases in the combined run. One Arabic resume case timed out during initial navigation with unfinished asset requests. All six ticket preflight cases passed on a separate run, including that test in 4.4 seconds. The initial timeout remains unexplained.
- Earlier runs also surfaced a two-scan shortfall during multi-second input pauses, a simulated 70 ms keypad interval that reached 81.6 ms, and a 404 during an overlapping local build. All three passed unchanged in the combined run. Reserve the build directory exclusively for the browser runner. Repeat rapid physical scans under load before commercial use.
- Independent reviews covered the dashboard, catalog, menu, stock count and till changes. The second review verified the snapshot correction. The final comparison above includes transaction costs and supersedes the first controller profile.

## Counting stock by barcode

The worksheet now indexes normalized SKU and barcode ownership with the existing search data and saved progress. Duplicate codes across rows remain ambiguous. The same code in both fields on one row counts once. A refreshed worksheet rebuilds the index. Moving an item to the top copies only the visible page.

A synthetic 1,010-row worksheet with 50 scans took 50.35 / 62.80 ms before and 3.26 / 5.15 ms after for lookup, summary and first-page preparation, including initial indexing. These are local CPU timings for the entire sequence. They exclude draft persistence, React rendering, hardware and network waits.

Reproduce with Node 24, one Vitest worker and 21 alternating pairs after three warmups. Use pending pieces numbered 0–1009, names Tea and شاي with row numbers, SKU T-i and barcodes 9000000+i. Scan rows 1009−17i for i from 0 through 49. Compare the first 40 IDs, missing and changed counts and blocked state on every scan against 5528202b. Sort times and use ranks 11 and 20.

## What changed for a person using the till

- [Sign-in](login.md) needed four script requests instead of seven. The form appeared 92 ms earlier in Arabic and 84 ms earlier in English on the constrained phone simulation.
- A repeated product pick now updates the ticket badge without rebuilding the other tile elements. In the mounted till with 1,010 loaded products, median click times in jsdom fell from 26.0 to 21.6 ms in English and 26.4 to 22.5 ms in Arabic. React Profiler render times went from 14.2 to 11.0 and 14.7 to 11.2 ms respectively. Compare forced remapping and reuse in ABBA order six times per locale. Click six times per block, discarding the first (60 observations per variant). Browser paint and scanner latency are excluded.
- [Chromium menu measurements](menu-browser.md) found that on a 960-item Arabic menu, five category crossings took 428 to 252 ms including frame waits. Remaining style and layout costs led to [simpler tile icons](menu-cues.md). Clearing a search back to all 960 products took 590 to 433 ms in a separate paired experiment. These experiments have different baselines. Their percentages cannot be added.

One local Arabic plan reload case hit the 5 s test limit. All 52 setup tests passed unchanged in isolation. Chromium also crashed creating a page before an Arabic scanner test. A two-CPU run of all five startup tests passed with retries disabled.

## Selecting a page of products

Toggling a checkbox keeps the price, stock and action controls in place when their inputs are unchanged. A refreshed product still updates the row and editing uses the current record. The selection limit stays in effect.

Compare `da0bd81c` with the ProductRow change in `66243175` using production React and Chromium at 1280×800. Load 1,010 active synthetic items, expand to 500 and alternate Select page and Clear. Measure from click through forced layout, excluding paint and network. After four warmups, the median of 14 samples per locale fell from 104.6 to 26.7 ms in Arabic and 107.1 to 22.4 ms in English. Reversing build order gave 111.6 to 22.1 ms and 126.3 to 23.8 ms respectively. These timings apply to bulk selection only.
