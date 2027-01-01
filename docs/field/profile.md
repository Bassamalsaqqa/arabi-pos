# Till profile · 1 January 2027

Measured commit `f90b7ee57025b5ea2345b98c43d11301b9e38daa` before concurrent UI work was integrated. Shared Linux worker, PHP 8.4.29, private socket-only MySQL 8.4.13, READ COMMITTED, synthetic data. All times are milliseconds, nearest-rank p50 / p95. No hosted latency or throughput inference.

## Authenticated server search

Use the [scale harness](../../scripts/bench-backend-scale.php) catalog fixture with one register, 10 featured and 1,000 bulk items, one modifier link. Rotate `cardamom`, `قهوة`, `بالهيل` on `GET /api/v1/products?till=1&search=…` with the cashier token. Time dispatch through termination, count QueryExecuted events including auth and sum their durations per request. Cold means first dispatch after bootstrap in each fresh PHP CLI process (20 per term). Warm means 50 rounds in one process after one discarded round. CLI OPcache off. The same seeded database stays running throughout.

| Term | Matches | Queries cold / warm | Cold kernel | Cold SQL | Warm kernel | Warm SQL |
|---|---:|---:|---:|---:|---:|---:|
| cardamom | 101 | 6–7 / 6–7 | 83.71 / 789.88 | 13.78 / 745.94 | 15.10 / 21.73 | 8.56 / 10.83 |
| بالهيل | 101 | 6–7 / 6 | 59.91 / 1086.09 | 8.08 / 1037.86 | 14.44 / 23.08 | 8.02 / 13.18 |
| قهوة | 202 | 6–7 / 6–7 | 137.34 / 832.38 | 97.84 / 783.55 | 17.34 / 23.95 | 9.50 / 14.02 |

All 210 measured requests returned 200. The [earlier 5,006 ms request](../STUDIO_SERVER_PROFILE.md) did not recur. The modifier lookup peaked at 4.59 ms. The slowest dispatch (2,009 ms, English) spent 3.10 ms on products and 1.39 ms on modifier links. Of 60 cold requests, 15 exceeded 500 ms, all among the 29 with seven queries. The other 31 peaked at 137.34 ms.

A separate 20-request cold check timed the token timestamp UPDATE explicitly. Six requests issued it. The slowest request took 95.32 ms including 6.09 ms for that update. The long tail disappeared during this check, so attributing the earlier delays to token writes or to Arabic text remains unjustified. Capture per-statement timing and storage waits together if it recurs.

## Arabic cashier sign-in to first ticket line

Local Vite production build in remote mode, one PHP development server serving both assets and Laravel over loopback, same catalog and open drawer. Benchmark settings include testing mode, bcrypt cost 4 and array cache. One headless Chromium 151.0.7922.34 worker at 1363 × 936. Each pair starts in a fresh context, then revisits after clearing cookies and web storage while retaining HTTP cache. Service workers blocked. Server and browser process remain running.

Login render runs from navigation start through a visible company field and two animation frames. Authentication is the login POST resource duration. Usable sale runs from form submission through authentication, confirming the single register, waiting for a product button, scanning F9 + `05980000` + Enter and observing a visible ticket line. It includes automation waits and excludes typing credentials, payment and posting. Do not add authentication twice.

| Browser cache | Login render | Authentication | Submit to usable sale |
|---|---:|---:|---:|
| Cold | 191.5 / 245.4 | 26.8 / 331.0 | 551.7 / 1710.9 |
| Warm | 105.5 / 146.7 | 27.3 / 145.5 | 468.9 / 1351.8 |

All 20 consecutive pairs completed without retries after harness setup. Cold visits had zero cached JS resources and warm visits had 18. The slowest cold path took 3,290.2 ms. With only 20 samples per condition, p95 is the second slowest. These measurements cover a local practice session and cannot predict sign-in under production password hashing, network or hosting conditions.
