# Till modifier lookup after 5528202b

For 1–500 search matches, use the existing primary key on
`product_modifier_group(product_id, modifier_group_id)` directly. The product
IDs come exclusively from the authenticated store's products relation with
the Product soft-delete scope applied. The same repeatable-read transaction
covers both reads. Rejoining products for these IDs repeated those checks.
The group join still excludes foreign and deleted groups even for malformed
links. Empty matches still skip the lookup. Full reads and searches above
500 retain both joins and avoid a large parameter list.

## Paired MySQL measurements

Follow the [active-only protocol](catalog-api.md#final-active-only-controller-comparison)
using ProductController from `5528202b` renamed BaseController and the candidate
in one process. PHP 8.4.29, MySQL 8.4.13, verified Laravel session isolation
REPEATABLE-READ. Each cell gives median / p95 milliseconds through serialization
for 31 alternating pairs after three warmups. Both runs used fresh disposable
instances. All 680 pairs including warmups matched byte for byte. SQL ordering
within each modifier array remains unspecified outside the measured plans.

| Links | Search | HEAD | Direct lookup | Repeat HEAD | Repeat direct lookup |
| --- | --- | ---: | ---: | ---: | ---: |
| Sparse | All | 12.20 / 18.02 | 11.88 / 17.55 | 25.37 / 40.19 | 25.10 / 35.32 |
| Sparse | B-999 | 4.04 / 4.74 | 3.86 / 4.73 | 7.08 / 11.35 | 7.34 / 11.04 |
| Sparse | cardamom | 7.10 / 8.31 | 5.79 / 6.34 | 14.04 / 21.23 | 11.33 / 17.29 |
| Sparse | بالهيل | 6.91 / 9.22 | 5.75 / 6.19 | 14.14 / 18.59 | 11.33 / 20.27 |
| Sparse | missing | 3.21 / 5.11 | 3.21 / 4.84 | 5.46 / 7.02 | 5.22 / 8.66 |
| Dense | All | 39.41 / 46.87 | 39.50 / 47.01 | 76.10 / 103.22 | 71.94 / 95.92 |
| Dense | B-999 | 4.17 / 4.83 | 4.06 / 5.92 | 6.42 / 9.85 | 6.34 / 9.68 |
| Dense | cardamom | 14.29 / 15.56 | 11.61 / 12.31 | 29.45 / 49.75 | 24.64 / 33.75 |
| Dense | بالهيل | 13.94 / 15.67 | 11.14 / 12.18 | 31.03 / 61.98 | 25.03 / 42.98 |
| Dense | missing | 3.06 / 3.46 | 3.08 / 3.63 | 6.69 / 14.93 | 7.22 / 15.56 |

For the repeat's 101-match searches only, also run HEAD with just the
product-ID filter removed. Alternate HEAD, candidate, control and the reverse.
All 136 control responses matched. English and Arabic respectively took
9.08 / 15.52 and 9.74 / 13.76 ms sparse, 56.70 / 67.15 and 58.23 / 83.62 ms
dense. Fetching every eligible link would save 2.25 and 1.59 ms at the sparse
median but more than double dense medians. The direct lookup reduces the
sparse penalty without eliminating it.

Compare within runs. The repeat experienced substantial worker memory and I/O
pressure. All four 101-match medians improved in both runs, but sparse Arabic
p95 rose in the repeat. Full-load p95 showed no consistent regression or gain.
These samples cannot rule out rare stalls or predict hosted latency.
