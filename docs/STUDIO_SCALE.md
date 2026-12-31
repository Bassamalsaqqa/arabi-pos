# Studio scale checks · synthetic data only

Compared main `253b082e` with runtime `7fd46060` using the same fixtures, lockfiles
and benchmark code from this PR. Backend harness revision `aec098f3`.
Shared Linux worker, 8 logical CPUs, concurrent background work, no CPU emulation.
Nearest-rank p95 is the maximum below 20 observations. Small samples and worker
load make these diagnostic measurements. They do not establish an 80% gain.

| Operation | n per build | Main p50 / p95 ms | Candidate p50 / p95 ms | Candidate detail |
| --- | ---: | ---: | ---: | --- |
| AR cold | 5 | 3071 / 3116 | 3059 / 3082 | 1,357,926 B, JS 196 / 239 ms, 14 commits |
| AR warm | 5 | 1798 / 1929 | 1787 / 1911 | 609,273 B, JS 116 / 137 ms, 15 commits |
| EN cold | 5 | 2661 / 2712 | 2690 / 2789 | 1,135,254 B, JS 212 / 269 ms, 14 commits |
| EN warm | 5 | 1719 / 1815 | 1794 / 1848 | 609,145 B, JS 117 / 160 ms, 15 commits |
| 1,010 products | 15 | 17.81 / 22.76 | 15.68 / 16.73 | 6 queries |
| EN search | 15 | 8.63 / 11.04 | 10.92 / 14.68 | 6 queries |
| AR search | 15 | 11.48 / 14.98 | 12.44 / 13.28 | 6 queries |
| Barcode | 20 | 9.77 / 12.89 | 7.39 / 8.40 | 6 queries |
| 30 lines | 12 | 61.72 / 69.03 | 47.52 / 62.65 | 31 queries |
| 200 lines | 8 | 197.60 / 242.77 | 170.98 / 213.90 | 41 queries |
| Two tills, distinct | 24 | 45.05 / 55.72 | 41.93 / 48.84 | 31 queries |
| Two tills, same SKU | 24 | 55.58 / 66.95 | 38.10 / 41.87 | 31 queries |
| Two stores | 24 | 26.89 / 45.88 | 28.64 / 68.12 | 31 queries |
| Sale alongside reads | 12 | 36.06 / 46.32 | 37.92 / 48.67 | 31 queries |
| 30 days | 5 | 237.56 / 240.35 | 370.77 / 462.69 | 32 queries |
| 366 days | 3 | 2736.16 / 2795.57 | 2597.75 / 2696.49 | 33 queries |

## Reading the results

- Chromium at 1366×768, production Vite assets over local HTTP and the SQLite
  test API. CDP applied 80 ms latency, 5 Mbit/s down and 1 Mbit/s up. Each new
  context navigated twice to the till. Timing ends when the 1,010 count is
  visible, fonts are ready and 12 visible photos have decoded. All rows have
  distinct image URLs using the same JPEG. This models separate downloads,
  with a fixed image size. Transfer includes completed
  responses until that point. Script time is per document. The React hook
  counts root commits. JS figures are p50 / p95 and bytes and commits are medians.
- Median cold WOFF2 transfers were 362,508 bytes Arabic and 139,980 English
  on both builds, zero warm. Both loaded Manrope 400/700 and IBM Plex Sans
  Arabic SemiBold. Arabic also loaded Regular, Medium and Bold. The additional
  Arabic font weight is material on a slow link. Preserve glyph coverage and
  weight distinctions until a smaller set passes readability trials.
- Backend rows time the Laravel HTTP kernel in process, including streamed
  response materialization, with no network or fresh PHP startup. MySQL 8.4.13
  used a private socket, global READ COMMITTED and application REPEATABLE READ.
  732 days contain 11,712 orders including 732 refunds, 244 voids and 32,208
  lines. The [paired SQLite experiment](NEXT_SESSION.md#annual-report-timing--2026-12-31)
  isolated the UTC conversion change. Its 13.4% median reduction applies only
  to that service fixture. The larger comparison also includes label corrections.
- The slower 30-day run prompted a paired check. On the same seeded MySQL
  database, call each revision’s ReportingService::report for the last 30
  days once to warm up, then alternate which runs first for 15 pairs.
  Main p50/p95 was 223.53/262.12 ms and candidate 223.73/357.64 ms.
  The median slowdown did not repeat. The candidate maximum remains higher.
  Recheck tail latency on representative hardware before setting a target.
- Two cashiers selling distinct products in one store incurred 23 row waits
  versus 4 across two stores. The same-store comparison includes shared
  drawer and receipt sequencing. It cannot isolate the store lock. Kept
  transaction boundaries intact. Each build reconciled 24 sales per write
  scenario and 12 alongside reads against cash events, stock movements and
  sequential unique receipts.

## Repeat locally

Use disposable source directories for each revision. Copy the two benchmark
scripts and the [browser recipe](studio/audit/studio-transfer.spec.ts.txt)
from the PR into the same paths on both revisions. Node 24.22.1,
Playwright 1.62.1 with its Chromium, PHP 8.4.29 CLI with pcntl, SQLite and
PDO MySQL, Composer and MySQL 8.4.13 are required. Use an unprivileged user
and fresh development configuration. Keep all merchant credentials out.

```bash
npm ci
(cd backend && composer install --no-interaction && cp .env.example .env && php artisan key:generate)
npx playwright install chromium
cp -n docs/studio/audit/studio-transfer.spec.ts.txt e2e/studio-transfer.spec.ts
CI=1 E2E_BUILD=1 node scripts/run-e2e.mjs e2e/studio-transfer.spec.ts --retries=0 --reporter=list
MYSQLD="$(command -v mysqld)" bash scripts/bench-backend-scale.sh
```

Group the 20 MEASURE records by locale and load. The shell runner starts
a new socket-only server in a private temporary directory, prints aggregate
JSON and stops and removes that instance on exit. It accepts section names
`catalog tickets concurrency reports`. Never pass a running server or reuse
a data directory. Discard the disposable source directories after collecting results.

## Follow-up · first catalog paint and search

The [server profile](STUDIO_SERVER_PROFILE.md) separates query costs and matched
searches over 400 measured requests. One 5 s stall remains unexplained.
Most report time was in SQL. We retained the financial aggregates, substring
search and transaction locks.

For the browser comparison repeat the recipe above with the updated spec,
using the same Chromium build, catalog and network limits for each run.
Compare the report-only revision `7c473a8b` with the 24-tile experiment
incorporated in `f72ab525`. The final code fills the first batch to 48 before
adding 48 more when scrolled. Neither measured viewport reached that step.
Search measures filling a unique late-catalog name through one matching tile
after the warm navigation. Times are milliseconds, five samples per cell,
median / maximum (nearest-rank p95).

| Operation | 48 initial | 24 initial | Median script time before → after |
| --- | ---: | ---: | ---: |
| Arabic cold | 3205 / 3500 | 2993 / 3046 | 287 → 199 |
| Arabic warm | 2067 / 6590 | 1755 / 1877 | 116 → 94 |
| Arabic search | 88 / 166 | 66 / 76 | — |
| English cold | 2750 / 2944 | 2658 / 2725 | 245 → 191 |
| English warm | 1929 / 2041 | 1709 / 1847 | 144 → 88 |
| English search | 111 / 156 | 74 / 85 | — |

The shared worker experienced intermittent memory pressure. A stalled first
attempt produced no samples. These sequential runs include the 6590 ms outlier
and cannot attribute timing differences solely to the code change. The repeatable
saving is 24 fewer initial tiles with all 12 visible photos decoded. Broad
search now needs only 25 matches to offer more. Larger screens may immediately
fill the next batch. A manual Show more user may need one extra press.

- Both builds made eight API reads at the measurement point (482,833 bytes),
  and median React root commits remained 14 cold and 15 warm. Keep fresh
  register, stock and drawer reads. The fixture uses an uncompressed test API.
- Native lazy loading already limited median cold downloads to 12 photos.
  Cold transfer was about 1.36 MB Arabic and 1.14 MB English on both builds.
  The measured change reduces rendering work without a material byte saving.
- Arabic and English cold font bytes remained 362,508 and 139,980. The shared
  hosting rules cache hashed WOFF2 assets for one year. Both warm runs transferred
  zero font bytes. Preloading every weight would charge English sessions for
  unused fonts. We retained the approved Arabic weights and existing cache policy.
