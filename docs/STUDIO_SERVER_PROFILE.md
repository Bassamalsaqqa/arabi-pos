# Till search and 30-day report · isolated MySQL

Two independently seeded runs on the same checkout, 50 measured HTTP 200 responses per row per run. Times are p50 / p95 in milliseconds. SQL includes authentication. An occasional token timestamp update adds one query.

| Request | Queries | Kernel A | Kernel B | SQL A | SQL B |
| --- | ---: | ---: | ---: | ---: | ---: |
| EN cardamom | 6–7 | 16.85 / 26.84 | 17.86 / 33.57 | 10.70 / 18.08 | 11.48 / 25.74 |
| AR قهوة | 6 | 17.80 / 27.58 | 19.28 / 38.45 | 11.78 / 19.12 | 12.46 / 29.71 |
| AR بالهيل | 6–7 | 16.31 / 31.76 | 18.21 / 30.00 | 11.21 / 21.38 | 11.91 / 22.94 |
| 30 days through today | 32–33 | 293.03 / 415.21 | 317.23 / 488.37 | 263.16 / 368.43 | 287.14 / 445.23 |

## Where time went

**Search.** The standard terms differ in selectivity. In the 1,010-product fixture, قهوة includes cold brew as well as cardamom coffee (202 matches, 118,845 bytes). بالهيل and cardamom select the same 101 products (69,794 bytes). MySQL estimated 1,010 candidates using the store portion of the store/SKU index. It still has to test substring matches across both names, SKU and barcode. Switching to prefix matching would drop valid results.

The product SELECT took 7.97 / 13.72 ms for English and 8.23 / 17.53 ms for matched Arabic in A, then 8.69 / 19.38 and 8.41 / 18.09 ms in B. The direction changed between runs. Keep the outlier in B. Round 44 of قهوة took 5,006.48 ms, including 4,713.88 ms in the shared modifier lookup and 285.35 ms in the product SELECT. The cause of that isolated stall remains unresolved.

**Reports.** The 732-day fixture contains 11,712 orders including 732 refunds and 244 voids, with 32,208 lines. The endpoint includes the prior 30 days and current balances. Six SELECTs account for much of the wait. Each period needs a line summary and grouped fractional costs. Current product and category breakdowns each aggregate lines again.

Summed per request, these six queries took 161.86 / 229.84 ms in A and 175.87 / 270.87 ms in B. On the three slowest requests in each run, they took 220–297 ms of 415–537 ms total. Plans showed indexed order date and void ranges and indexed item lookups. Product and category queries alone had p95s of 50.17 and 55.25 ms in A, 59.48 and 58.49 ms in B.

**Decision.** Keep the backend unchanged. A shared aggregate would need proof of identical fractional costs, void handling and historical labels. No safe shortcut demonstrated a gain within the scope of this profile.

## Reproduce on d6cf3157

Use the [scale harness](STUDIO_SCALE.md) with PHP 8.4.29, locked Composer dependencies and disposable MySQL 8.4.13. Run from the repository root. Keep the socket checks, environment isolation, migrations and fixtures intact.

```sh
MYSQLD="$(command -v mysqld)" bash scripts/bench-backend-scale.sh catalog reports
```

That command includes other endpoints and uses smaller samples. For the focused profile, make a temporary copy of both harness files under a private directory's `scripts/`, link its sibling `backend` to the checkout's backend, and run the same command from that directory. Add `--innodb-ddl-threads=1` to the temporary shell script’s MySQL options. The default stalled building a migration index after a thread creation failure. Adjust the temporary PHP copy as follows.

1. Keep both seeders but skip their endpoint timing blocks. After computing `$from30`, use the original authenticated GETs for `cardamom`, `قهوة` and the 30-day range ending today. Include an additional Arabic `بالهيل` search to match the English result set. Use `rawurlencode` for Arabic.
2. Warm each once, then run 50 rounds sequentially. Alternate forward and reverse order, starting forward with English, Arabic, matched Arabic, report. Call `dispatchApi` and require HTTP 200 every time. Record elapsed milliseconds and response bytes. In its existing query listener collect QueryExecuted time and SQL template by position per request. Keep credentials and bindings out of logs.
3. Sum query times per request before computing percentiles. Use nearest ranks 25 and 48 for p50 and p95. Align SELECTs by position after excluding the occasional token last-used UPDATE from positional analysis only. For plans, replay SELECTs with their original bindings through `EXPLAIN FORMAT=JSON` outside the timed region on the private socket only.

These are warm Laravel HTTP kernel timings including response creation, without network or per-request PHP startup. Query time includes driver work. The residual includes application work and scheduling delays. The shared worker cannot establish production latency or a regression against a different run.
