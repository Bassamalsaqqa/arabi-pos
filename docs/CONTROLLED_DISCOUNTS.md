# Controlled Discounts

Phase A3 replaces the legacy free numeric order discount with explicit,
server-calculated discount snapshots.

## Contract

```ts
{
  type: "fixed" | "percentage";
  value: number;
  reasonCode: "promotion" | "loyalty" | "complaint" | "damaged" | "staff" | "other";
  reasonNote?: string;
}
```

`reasonNote` is mandatory when `reasonCode` is `other`. A checkout may carry
one discount per line and one order discount.

## Calculation Order

1. Laravel snapshots current product, modifier, price, and cost data.
2. Each line discount is calculated from that line's gross total.
3. The order discount is calculated from the subtotal remaining after line discounts.
4. The order discount is allocated proportionally across remaining line value.
5. The final eligible line receives the rounding remainder.
6. `discount_share = line_discount + order_discount_share`.
7. Payments must exactly equal the server-calculated total.

All financial calculations use integer cents. Client-supplied totals, names,
prices, and calculated discount amounts are ignored.

## Limits And Approval

- Owners and managers may apply any valid discount up to the eligible amount.
- Cashiers may directly apply discounts up to
  `discounts.cashierMaxPercent`, which defaults to 10 percent.
- A higher effective discount requires a `pos.discount` approval grant.
- Grants remain two-minute, single-use, store/user/register/action-bound, and
  transactionally consumed.
- The approving user is persisted on completed and held order snapshots.

The threshold uses the effective total discount, including line and order
discounts, divided by the gross subtotal. Splitting a discount across lines
cannot bypass the threshold.

## Reporting And Refunds

Daily JSON and CSV reports group discount totals by reason code. Orders preserve
entered discount data, calculated line discounts, allocated order discount
shares, and total discount per line. Refunds continue to use these immutable
per-line allocations.

Held tickets preserve the same discount inputs and allocations. Final checkout
still recalculates them against the live catalog and current role threshold.

## Deferred Scope

Automatic promotions, coupons, schedules, customer groups, and buy-one-get-one
rules are deferred. They must later emit the same immutable discount snapshot.

## Deployment

Run migration
`2026_07_23_120000_add_controlled_discount_snapshots.php` before deploying the
matching frontend. Existing orders remain valid with nullable metadata.
