# Backend API Contract — Draft

Draft REST contract for the Laravel backend. The identity/store-context slice
is implemented; remaining domain sections are planned unless marked otherwise.
All paths prefixed with `/api/v1`. JSON request/response. Bearer token auth
via `Authorization: Bearer <token>` (Sanctum), except `/auth/login` and
`/admin/auth/login`.

## Conventions

- All responses: `{ data, meta? }` for collections, `{ data }` for single.
- Errors: `{ error: { code, message, fields? } }` with HTTP status.
- Timestamps: ISO 8601 UTC.
- Money: integer minor units? **No** — keep two-decimal numbers (`1234.50`)
  to match current frontend contracts. ILS = 2 decimals.
- IDs: ULIDs as strings.
- All store-scoped endpoints derive `store_id` from the authenticated user.
  Sending a different `store_id` returns `403`.
- Pagination: `?page=1&per_page=50`. Response: `meta: { page, per_page, total }`.
- Filtering: query string keys mirror the existing `src/services/api/*` calls.

A `permissions` note on each endpoint references the abilities listed in
[`BACKEND_PLANNING.md`](./BACKEND_PLANNING.md#roles--permissions).

---

## Auth & session

### `POST /auth/login` (implemented)

Request:
```json
{ "companyCode": "cafe-x", "username": "owner", "password": "secret" }
```

Response 200:
```json
{
  "data": {
    "token": "1|abc...",
    "user": { "id": "01H...", "name": "Owner", "role": "owner", "active": true },
    "tenant": { "id": "01H...", "companyCode": "cafe-x", "name": "Cafe X" },
    "stores": [{ "id": "01H...", "name": "Cafe X - Main", "currency": "ILS" }],
    "selectedStore": { "id": "01H...", "name": "Cafe X - Main", "currency": "ILS" },
    "abilities": ["pos.sell", "settings.manage"]
  }
}
```

Validation: `companyCode` and `username` required, `password` required min 4.
Rate limit 5/min/IP. A single accessible store is selected automatically;
multi-store users receive `selectedStore: null` and must select one.
Permissions: public.

### `POST /auth/logout` (implemented)
Revokes current token. 204. Auth required.

### `GET /auth/me` (implemented)
Returns `{ data: { user, tenant, stores, selectedStore, abilities } }`. Auth required.
Authenticated requests also verify that both user and tenant remain active;
suspension/deactivation revokes the current token immediately.

### `GET /auth/stores` / `POST /auth/select-store` (implemented)

Selection body: `{ "storeId": "01..." }`. The API verifies membership and
stores the selected context in the current Sanctum token's abilities. Business
endpoints never accept a caller-selected `storeId`; middleware resolves the
store from the authenticated token. Selecting a different tenant's store is
always `403`.

---

## Store / settings

### `GET /store` (implemented)
Returns the authenticated user's store with embedded `settings`.
Permissions: any authenticated user.

### `PATCH /store` (implemented for profile fields)
Body: partial `Store` (`name`, `nameAr`, `phone`, `address`, `taxNumber`,
`businessType`, `logoUrl`).
Permissions: `settings.manage`.

### `GET /store/settings` / `PATCH /store/settings`
Body mirrors `StoreSettings` (profile, currency, localization, payments,
receipt, roles, presets, operations, appearance, sidebar). All optional sub-objects.
Permissions: `settings.manage`.

---

## Users

These endpoints are implemented for the selected store. Membership role is
stored per store, allowing one tenant user to have different roles by branch.

### `GET /users?active=&role=`
List of `User`. Store-scoped.

### `POST /users`
```json
{ "name": "Sara", "username": "sara", "role": "cashier", "password": "secret" }
```
Validation: unique username per tenant, role enum, password >= 8.
Permissions: `users.manage`.

### `PATCH /users/{id}`
Partial body: `name`, `role`, `active`, optional `password`.
Permissions: `users.manage`. Cannot demote the last active `owner` or deactivate
self. Role, active-status, and password changes revoke the target user's tokens.

Activation/deactivation currently use `PATCH /users/{id}` with the `active`
field; dedicated action routes may be added later without changing semantics.

---

## Categories (implemented)

Category deletion deactivates and soft deletes the row. Existing products keep
their historical category foreign key; catalog records are never hard deleted.

### `GET /categories?active=`
### `POST /categories` — `{ name, color?, sortOrder? }`
### `PATCH /categories/{id}` — partial
### `DELETE /categories/{id}` - deactivates and soft deletes the category.
Permissions: `catalog.write` for writes.

---

## Products (implemented)

The implemented convenience paths are `GET /products/find-by-code?code=` and
`GET /products/low-stock`.

### `GET /products?active=&categoryId=&lowStock=&search=&barcode=&sku=`

Returns `Product[]`. `barcode` and `sku` parameters return at most one row.

### `POST /products`
```json
{
  "name": "Espresso",
  "categoryId": "c_01H...",
  "price": 12.0,
  "cost": 4.5,
  "sku": "ESP-S",
  "barcode": "1234567890123",
  "unit": "piece",
  "productType": "prepared_item",
  "trackStock": false,
  "soldOut": false,
  "stockQty": 0,
  "lowStockThreshold": 5,
  "modifierGroupIds": ["mg_01H..."],
  "imageUrl": null
}
```
Validation: `name` required, `price ≥ 0`, `barcode` unique per store when set,
`sku` unique per store when set.
Permissions: `catalog.write`.

`stockQty` on create creates an opening correction movement. Changing
`stockQty` through product update requires `inventory.adjust` and creates a
correction movement; the cached balance is never changed without a ledger row.

### `PATCH /products/{id}` — partial body. Permissions: `catalog.write`.

### `POST /products/{id}/duplicate` — returns the new `Product`. `catalog.write`.

### `POST /products/{id}/archive` / `POST /products/{id}/restore` — toggles `active`.

### `GET /products/low-stock` - convenience endpoint.

### `POST /products/import/preview`

Accepts `{ "rows": CatalogImportRow[] }` with at most 1,000 rows. Returns each
row's `create`, `update`, or `invalid` action plus a summary. Categories resolve
by active category name. Stock quantities and modifier links are excluded.

### `POST /products/import/apply`

Requires an `Idempotency-Key` header. Accepts the same payload, repeats
validation against current data, and applies the whole clean batch
transactionally. Any invalid row rejects the batch. Same-key/same-body replay
returns the original result; same-key/different-body reuse is rejected.

### `PATCH /products/bulk`

Accepts up to 500 distinct store-scoped `productIds`, one of `set_price`,
`set_cost`, `adjust_price_percent`, `adjust_cost_percent`, or `set_sold_out`,
and the corresponding numeric/boolean `value`. The operation is atomic and
audited.

`soldOut` is a temporary availability override. It does not alter stock and is
enforced again during checkout.

---

## Stock movements (implemented)

### `GET /products/{id}/stock-movements?limit=`
Returns `StockMovement[]` newest first.

### `POST /products/{id}/stock-movements`
```json
{ "delta": -2, "reason": "damage", "note": "Dropped" }
```
Validation: `delta` non-zero integer or decimal (kg/liter products), reason enum,
resulting `stock_qty` must be ≥ 0 unless `reason = correction`.
Permissions: `inventory.adjust`. Server writes the movement and updates
`products.stock_qty` in one transaction.

---

## Modifier groups (implemented)

### `GET /modifier-groups`
### `POST /modifier-groups` — `{ name, selectionType, required, minSelect?, maxSelect?, options: [...] }`
### `PATCH /modifier-groups/{id}` — partial
### `DELETE /modifier-groups/{id}` — blocked if referenced by products
Permissions: `catalog.write`.

Options use `POST /modifier-groups/{id}/options` and
`DELETE /modifier-groups/{id}/options/{optionId}`. Deletes use soft-delete
semantics. A linked group cannot be deleted until it is unlinked from products.

---

## POS orders (create/list/show implemented; refund/void pending Phase 4)

`POST /orders` requires an `Idempotency-Key` header. Reusing the key with the
same body returns the original order; reusing it with a different body returns
a validation error. The server ignores client cashier/name/price/line-total
snapshots, reloads store-owned products and modifiers, recalculates totals in
integer cents, validates payment settings, and writes the sale atomically.

### `GET /orders?status=&today=&limit=&customerId=&cashierId=`

### `POST /orders`
```json
{
  "items": [
    {
      "productId": "p_01H...",
      "name": "Espresso",
      "unitPrice": 12.0,
      "quantity": 2,
      "modifiers": [
        { "groupId": "mg_01H...", "optionId": "mo_01H...", "name": "Double", "priceDelta": 3.0 }
      ]
    }
  ],
  "discount": 0,
  "payments": [
    { "method": "cash", "amount": 30.0, "tenderedAmount": 50.0, "changeAmount": 20.0 }
  ],
  "customerId": null,
  "note": null,
  "status": "completed"
}
```

Validation:
- `items[].quantity > 0`, `unitPrice ≥ 0`.
- Sum of `payments.amount` must equal computed `total` (subtotal − discount).
- If any payment is `debt`, `customerId` required.
- If any payment is `cash`, an open `cash_session` is required; server
  attaches `cashSessionId`.
- Completed order creation always writes `status = completed`. Refund and void
  use dedicated endpoints.

Server computes `subtotal`, line `lineTotal`, `total`, and `receiptNumber`.
Completed checkout writes `sale` stock movements for tracked products.

Permissions: `pos.sell` for completed and held orders. `pos.discount` if
`discount > 0`.

### Held-order lifecycle

- `GET /held-orders`
- `POST /held-orders`
- `POST /held-orders/{id}/consume`
- `POST /held-orders/{id}/cancel`

Held carts are a separate non-financial resource. Consumption is atomic and
does not create a completed order. The client resumes the cart and submits
normal checkout after collecting payment.

### `POST /orders/{id}/refund`
```json
{
  "reason": "Customer changed mind",
  "lines": [
    { "orderItemId": "oi_01H...", "quantity": 1 }
  ]
}
```
Server creates a **new order** with `refundOfOrderId` set, each line carrying
`refundOfOrderItemId`, and negative totals/payments. Updates the original
order's `status` to `partially_refunded` or `refunded` and increments
`refundedAmount`. Writes `return` stock movements.

Validation: per-line `quantity ≤ original − alreadyRefunded(byOriginalLineId)`.
Permissions: `pos.refund`. Manager PIN required if `permissionMode = manager_pin_optional`.

### `POST /orders/{id}/void`
```json
{ "reason": "Wrong order rung up" }
```
Original order's `status → voided`, `voidReason`, `voidedAt`, `voidedByUserId`.
Reverses `sale` stock movements with `correction` reason rows.
Permissions: `pos.void`. Manager PIN as above.

### `GET /orders/{id}` — full order with items, modifiers, payments.

---

## Cash sessions

### `GET /cash-sessions?status=&from=&to=`
### `GET /cash-sessions/current` — open session for the authenticated cashier or null.
### `POST /cash-sessions`
```json
{ "openingFloat": 200.0, "notes": null }
```
Validation: cashier must have no other open session.
Permissions: `pos.sell`.

### `POST /cash-sessions/{id}/close`
```json
{ "closingAmount": 1240.5, "notes": "OK" }
```
Server computes `expectedCash` from sum of cash payments + opening float −
cash expenses − cash supplier payments. Stores `difference`.
Permissions: `pos.sell` (own session) or `users.manage` (any).

---

## Expenses

### `GET /expenses?from=&to=&cashSessionId=&category=&paymentMethod=`
### `POST /expenses`
```json
{ "category": "Cleaning", "amount": 35.0, "paymentMethod": "cash", "note": null }
```
Validation: if `paymentMethod = cash`, an open cash session is required;
server attaches `cashSessionId`.
Permissions: `expenses.write`.

### `DELETE /expenses/{id}` — soft delete within the same business day. `expenses.write`.

---

## Suppliers

### `GET /suppliers`
### `GET /suppliers/{id}` — supplier with totals (paid, remaining, count).
### `POST /suppliers` — `{ name, phone?, note? }` — `bills.pay` (or `catalog.write`).
### `PATCH /suppliers/{id}` — partial.
### `GET /suppliers/{id}/bills` — bills for one supplier.

## Supplier bills & payments

### `GET /supplier-bills?status=&supplierId=`
### `POST /supplier-bills`
```json
{
  "supplierId": "sp_01H...",
  "supplierName": "Acme",
  "invoiceNumber": "INV-001",
  "totalAmount": 1500.0,
  "dueDate": "2026-06-01",
  "note": null
}
```
Validation: `totalAmount > 0`, `supplierId` exists.
Permissions: `bills.pay`.

### `POST /supplier-bills/{id}/payments`
```json
{ "amount": 500.0, "method": "cash", "note": null }
```
Validation: `amount > 0`, `amount ≤ remainingAmount`. If `method = cash`,
open cash session required; server attaches `cashSessionId`.
Server recomputes `paidAmount`, `remainingAmount`, `status`.
Permissions: `bills.pay`.

---

## Customers & debts

### `GET /customers?search=` / `POST /customers` — `{ name, phone?, note? }`.
### `GET /customers/{id}` — with `totalDebt`.
### `GET /customer-debts?customerId=&type=` — ledger.
### `POST /customer-debts`
```json
{ "customerId": "cu_01H...", "type": "payment", "amount": 50.0, "note": null }
```
`type ∈ {charge, payment}`. `charge` is normally created automatically when
an order has a `debt` payment; manual entries allowed for adjustments.
Permissions: `pos.sell` for `payment`, `users.manage` for manual `charge`.

### `GET /customer-debts/totals` — `{ outstanding: number }`.

---

## Reports

### `GET /reports/daily?date=`
Returns `DailySalesSummary` matching the frontend type.

### `GET /reports/range?from=&to=`
Aggregates sales/expenses/refunds/voids/discounts/payables/debts.

### `GET /reports/lowStock` — alias to `/products/lowStock`.

### `POST /reports/export` — `{ kind: "csv"|"pdf"|"print", range }`. Returns
a signed URL. (Backend Phase 7+; frontend currently stubs this.)

Permissions: `reports.read`.

---

## Admin (platform-level, identity and tenant lifecycle implemented)

All under `/api/v1/admin/...`. Platform administrators use a separate
`PlatformAdmin` tokenable model and require the `admin.tenants.manage` ability;
merchant tokens are rejected even though both use Sanctum.

### `POST /admin/auth/login` — separate admin credentials.
### `GET /admin/auth/me` / `POST /admin/auth/logout`.
### `GET /admin/tenants` — list of `Tenant`.
### `POST /admin/tenants` — atomically creates tenant, initial store, and owner.
Requires `ownerPassword` meeting the platform password policy (6 characters
by default; configurable from 6 through 64 by a platform administrator).
### `GET /admin/tenants/{id}` — tenant with stores and users.
### `PATCH /admin/tenants/{id}` — profile, status, or plan. Suspension revokes merchant tokens.
### `POST /admin/tenants/{id}/stores` — creates a branch and grants owner/manager membership.
### `POST /admin/tenants/{id}/impersonate` — issues a short-lived
store-scoped token. Logged in `audit_logs` as `tenant.impersonate`.

Permissions: `admin.tenants.manage`.

The first administrator is created interactively with
`php artisan app:bootstrap-admin <email>`; no default credential is seeded.

---

## Audit log

### `GET /audit-logs?entityType=&entityId=&userId=&from=&to=`
Read-only. Permissions: `users.manage` (store-scoped) or `admin.tenants.manage`
(platform-scoped).
