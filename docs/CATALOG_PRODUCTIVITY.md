# Catalog Productivity

Updated: 2026-07-26.

## Scope

Roadmap phase B3 adds fast catalog maintenance without bypassing inventory or
historical order controls:

- CSV export and server-validated CSV import preview/apply.
- Bulk price, cost, percentage, and temporary sold-out updates.
- Scanner-readable Code 128 label printing for selected products.
- Existing per-user/store POS favorites plus per-user/store recent products.
- Manual sold-out availability independent from inventory quantity.

## Import Contract

Required CSV headers are `name`, `category`, and `price`. Supported optional
headers are `cost`, `sku`, `barcode`, `active`, `soldOut`, `trackStock`,
`lowStockThreshold`, `unit`, and `productType`.

The browser parses RFC-style quoted CSV fields and normalizes Arabic-Indic and
Persian digits. Laravel remains authoritative:

1. `POST /api/v1/products/import/preview` resolves active category names,
   validates values, detects duplicate file codes, and identifies create/update
   actions.
2. The UI blocks apply while any row is invalid.
3. `POST /api/v1/products/import/apply` requires `Idempotency-Key`, repeats the
   preview under current database state, and writes the clean batch in one
   transaction. Replaying the same key/body returns the original result; reusing
   the key with a different body is rejected.

CSV does not import stock balances, recipes, images, or modifier links. Stock
must change through receiving, stock count, or adjustment ledgers. Existing
modifier links and stock quantities are retained when an imported row updates a
product.

The current batch limit is 1,000 rows. A future asynchronous import job may be
needed before raising this limit.

## Bulk Updates

`PATCH /api/v1/products/bulk` accepts up to 500 distinct product IDs and one
operation:

- `set_price`
- `set_cost`
- `adjust_price_percent`
- `adjust_cost_percent`
- `set_sold_out`

Every product must belong to the selected store or the transaction is rejected.
Prices are clamped at zero and rounded to currency precision. Each successful
batch writes a business audit event.

## Sold-Out Behavior

`soldOut` is a manual, temporary availability override. It does not alter
`stockQty`. Sold-out products remain visible to catalog owners, appear
unavailable in POS, cannot be overridden by the cashier, and are rejected again
by Laravel during held-ticket validation or checkout. Setting the item available
does not override a genuine zero tracked-stock warning.

## Labels And Preferences

Selected products with a barcode render Code 128 SVG labels. Browser print CSS
prints only the label sheet. Physical scanner verification is still required
for each printer, paper size, scale setting, and barcode material.

Favorites and the 24 most recent POS products use scoped non-sensitive browser
preferences. Keys include tenant, store, and user identity. They are speed
preferences, not business records, and intentionally do not synchronize across
devices.

## Deployment

Deploy backend and frontend together, then run:

```bash
composer install --no-dev --prefer-dist --optimize-autoloader --no-interaction
php artisan migrate --force
php artisan optimize:clear
php artisan config:cache
php artisan route:cache
php artisan view:cache
```

Migration:

`2026_07_26_140000_add_catalog_productivity_fields.php`

## Acceptance Checklist

- Preview a clean CSV containing one create and one update.
- Confirm invalid categories and duplicate file codes block the whole import.
- Confirm an imported update preserves current stock and modifier links.
- Bulk-adjust two products and verify a foreign-store ID rejects the batch.
- Mark a product sold out and confirm POS and checkout reject it.
- Print Code 128 labels at 100% scale and scan them with the target device.
- Confirm favorites and recent products stay separated between users/stores.

## Remaining Risks

- Label layout and scan rate depend on printer DPI, browser scale, label stock,
  and scanner configuration; physical acceptance is mandatory.
- Large imports execute synchronously on shared hosting and are capped at 1,000
  rows. Measure production request duration before increasing the cap.
- Recent/favorite preferences are device-local by design.
- The frontend dependency audit still reports advisories whose available fixes
  require React Router 7 and ESLint 10 breaking upgrades. The app does not use
  user-controlled redirect targets; schedule those upgrades as a separate
  compatibility-tested maintenance phase.
