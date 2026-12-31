# Cashier search and ticket work

Measured against `51284508` using the mounted till in Vitest 4.1.12 and
jsdom, with synthetic products and local drafts. These counts describe CPU
work in the specified loops. They do not measure browser latency or total
checkout time.

| Interaction | Work counted | Base | Updated |
| --- | --- | ---: | ---: |
| Type the last digit of “Item 19” → “Item 191” | Search index reads | 192 | 3 |
| Type the last digit of “صنف ١٩” → “صنف ١٩١” | Search index reads | 192 | 3 |
| Scan 1000 twice on a 192-row tracked ticket | Line visits to calculate stock | 74,112 | 384 |

Search uses the previous complete result only when its normalized term is
a prefix and the index is unchanged. The first 25 hits of a broad search
cannot establish completeness. Paging, backspacing, a refreshed catalog
and a late match outside that first batch are covered by the grid tests.

For stock, reset a temporary counter after the restored ticket is ready.
On the base, count each callback in the `availableQuantity` reduction.
Each scan checks one addition and reviews 192 lines, each over 192 rows.
On the update, count each iteration of `ticketUnits`. Each scan rebuilds
one 192-row map shared with quantity badges. These counts exclude unrelated
work, including the old badge-only loop. Stock still rounds each row to
thousandths before summing. Editing a measured row still excludes the
replaced row.

Run the focused checks from the repository root with installed dependencies.

```sh
node_modules/.bin/vitest run --maxWorkers=1 src/test/pos-grid-cash.test.tsx \
  src/test/pos-cart.test.ts src/test/pos-cart-recovery.test.tsx \
  src/test/pos-ticket-review.test.ts src/test/cart-line-edits.test.tsx
```

The tests spy on index reads and aggregate builds without permanent
instrumentation. They also check focus and persisted quantity after both scans.
