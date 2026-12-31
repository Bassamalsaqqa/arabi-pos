# Till catalog modifier lookup

The [prior MySQL profile](../STUDIO_SERVER_PROFILE.md) recorded a single long modifier lookup. Its cause remains unknown. Independently of that stall, the till loaded every eligible product–group link even when a search matched nothing.

The till now reads the ordered products first. Zero results skip the link query. For 1–500 products, the same store and soft-delete checks apply with an additional bound list of matching product IDs. Larger sets retain the original join to cap parameter count and avoid extra round trips. The cap is a conservative bound, not a measured crossover. The editing endpoint, substring filters and checkout logic are unchanged.

## Paired controller measurements

Baseline `51284508`, PHP 8.4.29. Times in milliseconds show p50 / p95 for the controller including JSON creation. This excludes authentication, routing, startup and network time. The first runs overlapped other backend tests on a shared worker. Compare within each pair only.

| SQLite in memory | Matches | Before | After |
| --- | ---: | ---: | ---: |
| ITEM-1009 | 1 | 9.78 / 10.97 | 1.34 / 1.64 |
| cardamom | 101 | 11.55 / 16.53 | 5.04 / 7.33 |
| بالهيل | 101 | 13.48 / 20.46 | 5.43 / 8.84 |
| missing | 0 | 10.55 / 14.83 | 1.06 / 1.50 |
| All | 1,010 | 33.61 / 36.38 | 34.21 / 36.75 |

| MySQL 8.4.13 | Matches | Before | After |
| --- | ---: | ---: | ---: |
| ITEM-1009 | 1 | 24.61 / 29.42 | 3.53 / 5.50 |
| cardamom | 101 | 25.43 / 28.46 | 12.53 / 15.72 |
| بالهيل | 101 | 29.43 / 40.55 | 13.56 / 21.30 |
| missing | 0 | 38.57 / 43.32 | 4.12 / 4.66 |
| All | 1,010 | 50.28 / 1,681.73 | 51.54 / 2,648.47 |

The full MySQL read had severe tail stalls in both versions. Its modifier SQL p95 was 32.59 ms before and 43.71 ms after. The cause of the much larger controller outliers is unknown.

| Fresh MySQL repeat | Before | After |
| --- | ---: | ---: |
| ITEM-1009 | 23.85 / 33.21 | 3.16 / 4.09 |
| cardamom | 25.35 / 34.40 | 12.24 / 20.57 |
| بالهيل | 25.35 / 52.43 | 11.95 / 24.52 |
| missing | 49.24 / 218.22 | 4.13 / 5.44 |
| All | 38.59 / 289.22 | 37.42 / 1,628.50 |

Full-read p95 was worse in both comparisons despite similar medians. In the repeat, modifier SQL p95 fell from 66.18 to 46.13 ms. Full-catalog tail latency needs a quieter host to assess. No broad-read speedup is claimed. All 310 responses per run matched the per-term reference byte for byte. The existing modifier query has no explicit SQL order, so this comparison only establishes array order on these fixtures and plans.

The fixture yields 3,030 eligible link rows before filtering. The new lookup returns 3 for the SKU and 303 for either name. Empty results issue zero modifier queries instead of one. Full catalog reads still return all 3,030 links. These are returned rows, not database scan counts.

## Reproduction

1. Install locked Composer dependencies. In a private test directory, copy the baseline ProductController under the same namespace with class name BaselineController. Load both classes in one Laravel process. Use RefreshDatabase on in-memory SQLite.
2. Create one active trial tenant, one ILS store and three single-selection groups (Milk, Sugar, Ice). Insert products numbered 0 through 1009 in order. Use SKU `ITEM-{i}`, price 3, and English name `Cardamom {i}` with Arabic `قهوة بالهيل` for multiples of ten, otherwise `Tea {i}` and `شاي`. Attach all three groups in reverse creation order to each product.
3. For each search in the table (empty string for All), create a GET request to `/api/v1/products` with `till=1` and `search`. Time each controller's `index($request, $store)->getContent()` using `hrtime(true)`. Listen for QueryExecuted events mentioning `product_modifier_group`. Compare the complete response bytes outside the timer.
4. Warm both once per term. Run 30 pairs per term on the same fixture, alternating baseline first then candidate first. Use sorted ranks 15 and 29. For the permanent authenticated regression test run `php artisan test --filter=test_till_only_loads_links` from the backend with isolated testing configuration.

For MySQL, follow the [private socket setup](../STUDIO_SERVER_PROFILE.md#reproduce-on-d6cf3157) including the single DDL thread. In the temporary PHP harness retain all isolation checks and migrations, then replace the seed and timing sections with steps 2–4 inside one rolled-back transaction. Repeat on a fresh disposable instance.
