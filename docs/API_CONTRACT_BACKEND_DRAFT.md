# Backend API Contract — Draft

Draft REST contract for the future Laravel backend. **Not implemented.**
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

### `POST /auth/login`

Request:
```json
{ "username": "owner", "password": "secret" }
```

Response 200:
```json
{
  "data": {
    "token": "1|abc...",
    "user": { "id": "u_01H...", "name": "Owner", "role": "owner", "active": true },
    "store": { "id": "s_01H...", "name": "Cafe X", "currency": "ILS" }
  }
}
```

Validation: `username` required, `password` required min 4. Rate limit 5/min/IP.
Permissions: public.

### `POST /auth/logout`
Revokes current token. 204. Auth required.

### `GET /auth/me`
Returns `{ data: { user, store, abilities: ["pos.sell", ...] } }`. Auth required.

---

## Store / settings

### `GET /store`
Returns the authenticated user's store with embedded `settings`.
Permissions: any authenticated user.

### `PATCH /store`
Body: partial `Store` (name, phone, address, taxNumber, businessType, logoUrl).
Permissions: `settings.manage`.

### `GET /store/settings` / `PATCH /store/settings`
Body mirrors `StoreSettings` (profile, currency, localization, payments,
receipt, roles, presets, operations, appearance, sidebar). All optional sub-objects.
Permissions: `settings.manage`.

---

## Users

### `GET /users?active=&role=`
List of `User`. Store-scoped.

### `POST /users`
```json
{ "name": "Sara", "username": "sara", "role": "cashier", "password": "secret" }
```
Validation: unique username per store, role enum, password ≥ 6.
Permissions: `users.manage`.

### `PATCH /users/{id}`
Partial body: `name`, `role`, `active`, optional `password`.
Permissions: `users.manage`. Cannot demote the last `owner`.

### `POST /users/{id}/activate` / `POST /users/{id}/deactivate`
Permissions: `users.manage`. Cannot deactivate self.

---

## Categories

### `GET /categories?active=`
### `POST /categories` — `{ name, color?, sortOrder? }`
### `PATCH /categories/{id}` — partial
### `DELETE /categories/{id}` — soft delete; blocked if products reference it (use `?force=true` to archive instead)
Permissions: `catalog.write` for writes.

---

## Products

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
  "stockQty": 0,
  "lowStockThreshold": 5,
  "modifierGroupIds": ["mg_01H..."],
  "imageUrl": null
}
```
Validation: `name` required, `price ≥ 0`, `barcode` unique per store when set,
`sku` unique per store when set.
Permissions: `catalog.write`.

### `PATCH /products/{id}` — partial body. Permissions: `catalog.write`.

### `POST /products/{id}/duplicate` — returns the new `Product`. `catalog.write`.

### `POST /products/{id}/archive` / `POST /products/{id}/restore` — toggles `active`.

### `GET /products/lowStock` — convenience endpoint.

---

## Stock movements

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

## Modifier groups

### `GET /modifier-groups`
### `POST /modifier-groups` — `{ name, selectionType, required, minSelect?, maxSelect?, options: [...] }`
### `PATCH /modifier-groups/{id}` — partial
### `DELETE /modifier-groups/{id}` — blocked if referenced by products
Permissions: `catalog.write`.

---

## POS orders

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
- `status ∈ {held, completed}` on create. Refund/void use dedicated endpoints.

Server computes `subtotal`, line `lineTotal`, `total`, `receiptNumber`.
On `completed`: writes `sale` stock movements for tracked products; on `held`:
no stock movement.

Permissions: `pos.sell` for completed, `pos.sell` for held. `pos.discount` if
`discount > 0`.

### `POST /orders/{id}/complete` — promote `held → completed` with optional payments body. Same validation.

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

## Admin (platform-level)

All under `/api/v1/admin/...`, separate Sanctum guard `super_admin`.

### `POST /admin/auth/login` — separate admin credentials.
### `GET /admin/tenants?plan=&status=&search=` — list of `Tenant`.
### `GET /admin/tenants/{id}` — tenant with usage stats.
### `PATCH /admin/tenants/{id}` — `{ status?, plan? }`.
### `POST /admin/tenants/{id}/impersonate` — issues a short-lived
store-scoped token. Logged in `audit_logs` as `tenant.impersonate`.

Permissions: `admin.tenants.manage`.

---

## Audit log

### `GET /audit-logs?entityType=&entityId=&userId=&from=&to=`
Read-only. Permissions: `users.manage` (store-scoped) or `admin.tenants.manage`
(platform-scoped).
