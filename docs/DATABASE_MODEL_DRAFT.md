# Database Model — Draft

Draft MySQL 8 schema for the backend. Identity tables are implemented; the
remaining domain tables are planned. Aligns
with [`API_CONTRACT_BACKEND_DRAFT.md`](./API_CONTRACT_BACKEND_DRAFT.md) and
the existing TypeScript contracts in `src/types/index.ts`.

## Conventions

- Engine: **InnoDB**, charset **`utf8mb4`**, collation **`utf8mb4_unicode_ci`**.
- Primary keys: `CHAR(26)` ULIDs (`id`).
- Money: `DECIMAL(12,2)`. Quantities: `DECIMAL(12,3)` (kg/liter friendly).
- Timestamps: `TIMESTAMP NULL` with `created_at`, `updated_at`.
- Soft delete: `deleted_at TIMESTAMP NULL` on entities the user can hide.
  Append-only ledgers (orders, payments, movements) are **never** soft-deleted.
- Multi-tenant scoping: `store_id CHAR(26) NOT NULL` on every store-scoped
  table, indexed first in composite indexes.
- Snapshots: order/refund/payment rows snapshot textual data (`name`,
  `unit_price`) at the time of the transaction. Historic rows do NOT join
  to live product columns for display.

---

## `tenants` (only when SaaS becomes real)

| Column          | Type           | Notes                                  |
|-----------------|----------------|----------------------------------------|
| id              | CHAR(26) PK    |                                        |
| name            | VARCHAR(160)   |                                        |
| owner_email     | VARCHAR(190)   | UNIQUE                                 |
| plan            | ENUM           | `trial`, `basic`, `pro`                |
| status          | ENUM           | `active`, `suspended`, `trial`         |
| city            | VARCHAR(80)    |                                        |
| created_at, updated_at |         |                                        |
| deleted_at      | TIMESTAMP NULL | soft delete                            |

Indexes: `(status)`, `(plan)`, `(owner_email)`.

## `stores`

| Column        | Type         | Notes                                       |
|---------------|--------------|---------------------------------------------|
| id            | CHAR(26) PK  |                                             |
| tenant_id     | CHAR(26) FK  | nullable for single-tenant deployments      |
| name          | VARCHAR(160) |                                             |
| currency      | CHAR(3)      | default `ILS`                               |
| phone         | VARCHAR(40)  |                                             |
| address       | VARCHAR(255) |                                             |
| tax_number    | VARCHAR(40)  |                                             |
| business_type | VARCHAR(80)  |                                             |
| logo_url      | VARCHAR(500) |                                             |
| settings      | JSON         | full `StoreSettings` blob (small + queryable) |
| theme         | JSON         |                                             |
| sidebar       | JSON         |                                             |
| created_at, updated_at, deleted_at |   |                                       |

FK: `tenant_id → tenants.id ON DELETE SET NULL`.
Indexes: `(tenant_id)`, `(name)`.

## `users`

| Column        | Type        | Notes                                         |
|---------------|-------------|-----------------------------------------------|
| id            | CHAR(26) PK |                                               |
| tenant_id     | CHAR(26) FK | NOT NULL                                      |
| name          | VARCHAR(120)|                                               |
| username      | VARCHAR(80) | UNIQUE per tenant                             |
| email         | VARCHAR(190)| nullable                                      |
| password      | VARCHAR(255)| hashed by Laravel                             |
| active        | TINYINT(1)  | default 1                                     |
| created_at, updated_at, deleted_at |   |                                       |

FK: `tenant_id → tenants.id ON DELETE CASCADE`.
Indexes: `UNIQUE (tenant_id, username)`. Store access and role live in
`store_user (store_id, user_id, role)` with a composite primary key. This
matches the frontend's multi-branch user model and avoids duplicating users.

## `roles` & `permissions` (Spatie tables; optional in MVP)

If using `spatie/laravel-permission`, the standard tables are:

- `permissions (id, name, guard_name)`
- `roles (id, name, guard_name)`
- `model_has_permissions`, `model_has_roles`, `role_has_permissions`

For MVP a simple `users.role` enum is enough; introduce Spatie when granular
overrides become necessary.

---

## `categories`

| Column     | Type         | Notes              |
|------------|--------------|--------------------|
| id         | CHAR(26) PK  |                    |
| store_id   | CHAR(26) FK  |                    |
| name       | VARCHAR(120) |                    |
| color      | VARCHAR(40)  | nullable           |
| sort_order | INT          | default 0          |
| active     | TINYINT(1)   | default 1          |
| timestamps + deleted_at |  |                    |

Indexes: `(store_id, active, sort_order)`.

## `products`

| Column              | Type          | Notes                                  |
|---------------------|---------------|----------------------------------------|
| id                  | CHAR(26) PK   |                                        |
| store_id            | CHAR(26) FK   |                                        |
| category_id         | CHAR(26) FK   | nullable on delete SET NULL            |
| name                | VARCHAR(160)  |                                        |
| price               | DECIMAL(12,2) |                                        |
| cost                | DECIMAL(12,2) | nullable                               |
| sku                 | VARCHAR(80)   | UNIQUE per store when not null         |
| barcode             | VARCHAR(80)   | UNIQUE per store when not null         |
| image_url           | VARCHAR(500)  | nullable                               |
| active              | TINYINT(1)    | default 1                              |
| track_stock         | TINYINT(1)    | default 0                              |
| stock_qty           | DECIMAL(12,3) | denormalized cache; rebuilt from movements |
| low_stock_threshold | DECIMAL(12,3) | default 5                              |
| unit                | ENUM          | `piece`, `box`, `kg`, `liter`          |
| product_type        | ENUM          | `retail_item`, `prepared_item`, `service` |
| timestamps + deleted_at |          |                                        |

Indexes: `(store_id, active)`, `(store_id, category_id)`,
`UNIQUE (store_id, sku)`, `UNIQUE (store_id, barcode)`,
`(store_id, track_stock, stock_qty)` for low-stock queries.

## `product_modifier_groups` (mapping table)

| Column            | Type        |
|-------------------|-------------|
| product_id        | CHAR(26) FK |
| modifier_group_id | CHAR(26) FK |

PK `(product_id, modifier_group_id)`, both FKs `ON DELETE CASCADE`.

## `modifier_groups`

| Column         | Type        | Notes                            |
|----------------|-------------|----------------------------------|
| id             | CHAR(26) PK |                                  |
| store_id       | CHAR(26) FK |                                  |
| name           | VARCHAR(120)|                                  |
| selection_type | ENUM        | `single`, `multiple`             |
| required       | TINYINT(1)  |                                  |
| min_select     | INT         | nullable                         |
| max_select     | INT         | nullable                         |
| timestamps + deleted_at |    |                                  |

Indexes: `(store_id)`.

## `modifier_options`

| id | group_id FK | name | price_delta DECIMAL(12,2) | timestamps + deleted_at |

Index: `(group_id)`. FK `ON DELETE CASCADE`.

---

## `stock_movements` (append-only)

Implemented in Phase 2. Every inventory mutation writes the movement and
updates `products.stock_qty` under a row lock in one database transaction.
`unit_cost_snapshot` preserves the product cost at movement time. Starter
presets and initial product quantities also create opening correction rows.

| Column            | Type           | Notes                                |
|-------------------|----------------|--------------------------------------|
| id                | CHAR(26) PK    |                                      |
| store_id          | CHAR(26) FK    |                                      |
| product_id        | CHAR(26) FK    |                                      |
| product_name      | VARCHAR(160)   | snapshot                             |
| delta             | DECIMAL(12,3)  | signed                               |
| reason            | ENUM           | `restock`, `correction`, `damage`, `waste`, `return`, `sale` |
| note              | VARCHAR(255)   | nullable                             |
| order_id          | CHAR(26) FK    | nullable; set for `sale` and `return`|
| created_by_user_id| CHAR(26) FK    | nullable                             |
| created_at        |                | no updated_at                        |

No soft delete. Indexes: `(store_id, product_id, created_at)`,
`(order_id)`.

---

## `cash_sessions`

Implemented with nullable unique `open_key`: an open row stores its `store_id`
there and close clears it, providing a database-level one-open-session guard
that works on both SQLite and MySQL without partial indexes.

| Column          | Type          | Notes                                 |
|-----------------|---------------|---------------------------------------|
| id              | CHAR(26) PK   |                                       |
| store_id        | CHAR(26) FK   |                                       |
| opened_by_user_id | CHAR(26) FK |                                       |
| opened_at       | TIMESTAMP     |                                       |
| closed_at       | TIMESTAMP NULL|                                       |
| opening_float   | DECIMAL(12,2) |                                       |
| closing_amount  | DECIMAL(12,2) | nullable                              |
| expected_cash   | DECIMAL(12,2) | nullable                              |
| difference      | DECIMAL(12,2) | nullable                              |
| denomination_counts | JSON NULL | immutable close count snapshot         |
| closing_method  | VARCHAR(20)   | `amount` or `denominations`             |
| variance_reason | VARCHAR(500) NULL | required above configured threshold |
| close_approved_by_user_id | CHAR(26) FK NULL | approving manager       |
| status          | ENUM          | `open`, `closed`                      |
| notes           | VARCHAR(255)  | nullable                              |
| created_at, updated_at |        |                                       |

No soft delete. Indexes: `(store_id, status)`,
`UNIQUE (store_id, opened_by_user_id) WHERE status='open'` (enforced via
partial unique or app-level check; MySQL needs functional/generated column).

## `stock_counts` and `stock_count_items`

`stock_counts` stores the store, full/cycle type, name, status, creator,
submitter, approver, notes, and lifecycle timestamps. `stock_count_items`
snapshots product id/name/SKU/barcode/unit, expected quantity, counted
quantity, and variance. Unique `(stock_count_id, product_id)`.

Approved count lines are immutable. Non-zero variances post append-only stock
movements with `reference_type = stock_count` and `reference_id = count id`.

## Purchase Orders And Receiving

- `purchase_orders`: store/supplier scope, sequential number, lifecycle,
  expected date, supplier snapshot, estimated total, user/timestamps
- `purchase_order_items`: product/SKU/unit snapshots, ordered and disposition
  quantities, estimated cost, cumulative supplier returns
- `purchase_receipts` and `purchase_receipt_items`: append-only idempotent
  delivery headers and accepted/damaged/rejected/backordered cost snapshots
- `supplier_returns` and `supplier_return_items`: append-only idempotent
  physical returns bounded by net accepted stock
- optional `supplier_bills.purchase_order_id` and `purchase_receipt_id` link
  financial liability without changing receiving truth

## Inventory Transfers

- `inventory_transfers`: tenant, source/destination stores, per-source
  `TR-000001` number, lifecycle, creator, note, and timestamps
- `inventory_transfer_items`: source/destination product IDs and immutable
  product/SKU/barcode/unit/cost snapshots with requested, sent, and received
  quantities
- `inventory_transfer_receipts`: append-only idempotent destination receipt
  headers with request hashes
- `inventory_transfer_receipt_items`: immutable destination product and
  received-quantity facts

Unique constraints prevent duplicate source products per transfer and duplicate
item lines per receipt. Transfer status is
`draft|sent|partially_received|received|cancelled`.

---

## `cash_drawer_events` (append-only)

The authoritative expected-cash journal. Amount is signed: cash entering the
drawer is positive and cash leaving it is negative.

| Column | Type | Notes |
| --- | --- | --- |
| id | CHAR(26) PK | |
| store_id | CHAR(26) FK | authenticated store |
| cash_session_id | CHAR(26) FK | |
| register_id | CHAR(26) FK NULL | |
| created_by_user_id | CHAR(26) FK NULL | system backfill may be null |
| approved_by_user_id | CHAR(26) FK NULL | |
| type | VARCHAR(32) | movement kind |
| amount | DECIMAL(14,2) | signed |
| reason_code, reason_note | VARCHAR NULL | |
| source_type, source_id | VARCHAR, CHAR(26) | immutable source identity |
| idempotency_key | VARCHAR(100) NULL | required for manual events |
| created_at | TIMESTAMP | no updated timestamp |

Unique constraints: `(cash_session_id, source_type, source_id)` and
`(store_id, idempotency_key)`. No update, delete, or soft delete API.

---

## `orders`

Implemented with `idempotency_key` and `request_hash`, both scoped by store.
`store_receipt_sequences` is row-locked to issue `R-000001` style numbers.
Checkout snapshots and all financial/inventory/debt writes share one database
transaction. Refund and void mutations remain Phase 4 work.

| Column            | Type          | Notes                                  |
|-------------------|---------------|----------------------------------------|
| id                | CHAR(26) PK   |                                        |
| store_id          | CHAR(26) FK   |                                        |
| receipt_number    | VARCHAR(40)   | UNIQUE per store                       |
| cash_session_id   | CHAR(26) FK   | nullable                               |
| cashier_id        | CHAR(26) FK   |                                        |
| cashier_name      | VARCHAR(160)  | immutable display-name snapshot        |
| customer_id       | CHAR(26) FK   | nullable                               |
| subtotal          | DECIMAL(12,2) |                                        |
| discount          | DECIMAL(12,2) | default 0                              |
| discount_type/value | VARCHAR / DECIMAL | nullable entered order discount |
| discount_reason_code/note | VARCHAR | nullable immutable reason snapshot |
| discount_approved_by_user_id | CHAR(26) FK | nullable approving manager |
| total             | DECIMAL(12,2) |                                        |
| status            | ENUM          | `held`, `completed`, `voided`, `refunded`, `partially_refunded` |
| refund_of_order_id| CHAR(26) FK   | nullable; self-FK                      |
| refunded_amount   | DECIMAL(12,2) | default 0; only on originals           |
| void_reason       | VARCHAR(255)  | nullable                               |
| voided_at         | TIMESTAMP NULL|                                        |
| voided_by_user_id | CHAR(26) FK   | nullable                               |
| refund_reason     | VARCHAR(255)  | nullable                               |
| note              | VARCHAR(255)  | nullable                               |
| created_at, updated_at |        |                                        |

No soft delete. Immutable after `completed` except for the refund/void columns
above. Indexes: `(store_id, created_at)`, `(store_id, status)`,
`(cash_session_id)`, `(refund_of_order_id)`,
`UNIQUE (store_id, receipt_number)`.

## `order_items`

| Column                  | Type          | Notes                              |
|-------------------------|---------------|------------------------------------|
| id                      | CHAR(26) PK   |                                    |
| order_id                | CHAR(26) FK   | ON DELETE CASCADE                  |
| product_id              | CHAR(26) FK   | nullable on delete SET NULL        |
| name                    | VARCHAR(160)  | snapshot                           |
| category_id_snapshot    | CHAR(26)      | nullable reporting snapshot        |
| category_name_snapshot  | VARCHAR(160)  | nullable reporting snapshot        |
| unit_price              | DECIMAL(12,2) | snapshot                           |
| quantity                | DECIMAL(12,3) |                                    |
| line_total              | DECIMAL(12,2) | computed at write                  |
| line_discount           | DECIMAL(12,2) | calculated line-level discount     |
| order_discount_share    | DECIMAL(12,2) | allocated order-level discount     |
| discount_share          | DECIMAL(12,2) | total of both discount components  |
| discount type/value/reason | mixed     | immutable entered line discount    |
| refund_of_order_item_id | CHAR(26) FK   | nullable; self/cross order         |

Indexes: `(order_id)`, `(refund_of_order_item_id)`.

## `order_item_modifiers`

| id | order_item_id FK | group_id | option_id | name | price_delta DECIMAL(12,2) |

Snapshots, no live FK constraint required to modifier tables (use SET NULL).
Index: `(order_item_id)`.

## `registers`

- `id` ULID PK
- `store_id` FK
- `name`
- `code`
- `active`
- `last_seen_at` nullable
- timestamps
- unique `(store_id, code)`

`personal_access_tokens.register_id` stores the selected register. It is
cleared when the user selects another store.

`store_user.pin` stores the hashed per-store staff PIN. It is nullable and is
never serialized.

## `approval_grants`

- `id` ULID PK
- `store_id` FK
- `register_id` nullable FK
- `requested_by_user_id` FK
- `approved_by_user_id` FK
- `action`
- `token_hash` unique SHA-256 hash
- `expires_at`
- `used_at` nullable
- timestamps

Approval grants are append-only audit support records. Consumption is
single-use, row-locked, and transactionally coupled to the protected mutation.

## `held_orders`

Store-scoped, non-financial cart state. Active tickets may transition to
`consumed` or `cancelled` and are never hard deleted.

| Column | Type | Notes |
|---|---|---|
| id | CHAR(26) PK | ULID |
| store_id | CHAR(26) FK | tenant boundary |
| held_by_user_id | CHAR(26) FK | actor snapshot |
| customer_id | CHAR(26) FK NULL | optional |
| consumed_by_user_id | CHAR(26) FK NULL | resume actor |
| ticket_label | VARCHAR(40) | unique per store |
| payment_method | VARCHAR(20) | intent only |
| subtotal, discount, total | DECIMAL(12,2) | hold-time snapshots |
| status | VARCHAR(20) | `active`, `consumed`, `cancelled` |
| note | TEXT NULL | |
| consumed_at, cancelled_at | TIMESTAMP NULL | lifecycle |

`held_order_items` and `held_order_item_modifiers` mirror the relevant order
snapshot columns. They do not write payments, stock movements, debt movements,
receipt sequences, or cash-session totals.

## `payments`

| Column          | Type          | Notes                                |
|-----------------|---------------|--------------------------------------|
| id              | CHAR(26) PK   |                                      |
| order_id        | CHAR(26) FK   |                                      |
| method          | ENUM          | `cash`, `card`, `debt`               |
| amount          | DECIMAL(12,2) |                                      |
| tendered_amount | DECIMAL(12,2) | nullable; cash only                  |
| change_amount   | DECIMAL(12,2) | nullable; cash only                  |
| customer_id     | CHAR(26) FK   | nullable; required when `debt`       |
| created_at      |               |                                      |

Index: `(order_id)`, `(customer_id, method)`.

### Refund / void metadata

Carried directly on `orders` (see above). No separate `refunds` table —
refund orders ARE orders with `refund_of_order_id` set. This matches the
frontend contract and keeps a single ledger.

---

## `expenses`

| Column            | Type          | Notes                              |
|-------------------|---------------|------------------------------------|
| id                | CHAR(26) PK   |                                    |
| store_id          | CHAR(26) FK   |                                    |
| cash_session_id   | CHAR(26) FK   | nullable; required when `cash`     |
| category          | VARCHAR(120)  |                                    |
| amount            | DECIMAL(12,2) |                                    |
| payment_method    | ENUM          | `cash`, `card`, `transfer`, `other`|
| note              | VARCHAR(255)  | nullable                           |
| created_by_user_id| CHAR(26) FK   |                                    |
| created_at, updated_at, deleted_at |  |                                |

Indexes: `(store_id, created_at)`, `(cash_session_id)`.

---

## `suppliers`

| id | store_id FK | name | phone | note | timestamps + deleted_at |

Index: `(store_id)`.

## `supplier_bills`

| Column          | Type          | Notes                                  |
|-----------------|---------------|----------------------------------------|
| id              | CHAR(26) PK   |                                        |
| store_id        | CHAR(26) FK   |                                        |
| supplier_id     | CHAR(26) FK   |                                        |
| supplier_name   | VARCHAR(160)  | snapshot                               |
| invoice_number  | VARCHAR(80)   | nullable                               |
| total_amount    | DECIMAL(12,2) |                                        |
| paid_amount     | DECIMAL(12,2) | computed cache                         |
| remaining_amount| DECIMAL(12,2) | computed cache                         |
| status          | ENUM          | `unpaid`, `partial`, `paid`            |
| due_date        | DATE          | nullable                               |
| note            | VARCHAR(255)  | nullable                               |
| created_at, updated_at, deleted_at |  |                                |

Indexes: `(store_id, status)`, `(store_id, supplier_id)`,
`(store_id, due_date)`.

## `supplier_bill_payments` (append-only)

| Column          | Type          | Notes                                |
|-----------------|---------------|--------------------------------------|
| id              | CHAR(26) PK   |                                      |
| bill_id         | CHAR(26) FK   | ON DELETE CASCADE                    |
| amount          | DECIMAL(12,2) |                                      |
| method          | ENUM          | `cash`, `card`, `transfer`           |
| cash_session_id | CHAR(26) FK   | nullable; set when `method = cash`   |
| note            | VARCHAR(255)  | nullable                             |
| paid_at         | TIMESTAMP     |                                      |
| created_by_user_id | CHAR(26) FK| nullable                             |

Indexes: `(bill_id, paid_at)`, `(cash_session_id)`.

---

## `customers`

C1 adds optional email/address, nullable `credit_limit`,
`payment_terms_days`, and reversible `active` status.

| id | store_id FK | name | phone | note | total_debt DECIMAL(12,2) cache | timestamps + deleted_at |

Index: `(store_id, name)`.

## `customer_debt_movements` (append-only ledger)

C1 snapshots `due_at`, `balance_after`, and an optional per-store payment
`reference_number`. `customer_payment_sequences` allocates payment receipt
numbers transactionally. Payments are FIFO-allocated for aging reports; source
ledger rows remain immutable.

| Column      | Type          | Notes                                |
|-------------|---------------|--------------------------------------|
| id          | CHAR(26) PK   |                                      |
| store_id    | CHAR(26) FK   |                                      |
| customer_id | CHAR(26) FK   |                                      |
| customer_name | VARCHAR(160)| snapshot                             |
| type        | ENUM          | `charge`, `payment`                  |
| amount      | DECIMAL(12,2) | always positive                      |
| order_id    | CHAR(26) FK   | nullable; set when generated by POS  |
| note        | VARCHAR(255)  | nullable                             |
| created_at  |               |                                      |

Indexes: `(store_id, customer_id, created_at)`.

---

## `audit_logs`

| Column        | Type          | Notes                                |
|---------------|---------------|--------------------------------------|
| id            | CHAR(26) PK   |                                      |
| store_id      | CHAR(26) FK   | nullable for platform-level events   |
| user_id       | CHAR(26) FK   | nullable                             |
| action        | VARCHAR(80)   | e.g. `order.refund`, `order.void`, `tenant.impersonate` |
| entity_type   | VARCHAR(80)   |                                      |
| entity_id     | CHAR(26)      |                                      |
| before_json   | JSON          | nullable                             |
| after_json    | JSON          | nullable                             |
| ip            | VARCHAR(45)   |                                      |
| user_agent    | VARCHAR(255)  |                                      |
| created_at    |               | no updated_at                        |

Indexes: `(store_id, created_at)`, `(entity_type, entity_id)`,
`(user_id, created_at)`.

---

## `integration_incidents`

Durable external-service failures requiring operational review. This is not an
application-log replacement; it is the exception-inbox source for integrations.

| Column | Type | Notes |
|---|---|---|
| id | CHAR(26) PK | ULID |
| store_id | CHAR(26) FK | tenant scope |
| integration | VARCHAR(80) | provider or subsystem |
| operation | VARCHAR(120) | attempted operation |
| error_code | VARCHAR(120) | nullable machine code |
| message | VARCHAR(500) | operator-safe summary |
| context | JSON | nullable; must not contain secrets |
| occurred_at | TIMESTAMP | incident time |
| resolved_at | TIMESTAMP | nullable; unresolved while null |
| created_at, updated_at | TIMESTAMP | |

Index: `(store_id, resolved_at, occurred_at)`. Incidents are not hard deleted.
Future integrations must create and resolve them from store-scoped services.

---

## SaaS / billing tables (Phase 8+)

Add only if SaaS demo becomes real:

- `tenant_plans (id, name, monthly_price, features_json)`
- `tenant_subscriptions (id, tenant_id, plan_id, status, started_at, current_period_end)`
- `tenant_invoices (id, tenant_id, amount, status, issued_at, paid_at)`

Out of scope until billing is committed.

---

## Notes on immutable snapshots

- `order_items.name` / `unit_price` are snapshots. Renaming a product or
  changing its price never alters historical orders.
- `orders.cashier_name` and
  `order_items.category_id_snapshot/category_name_snapshot` preserve reporting
  attribution after users or categories are renamed or deactivated.
- `payments.amount` is final. Refunds are separate (negative) orders.
- `supplier_bills.supplier_name` is a snapshot but the read API prefers the
  live `suppliers.name` for display, falling back to the snapshot. This
  matches the current frontend behavior.
- `audit_logs.before_json` / `after_json` are the canonical record of any
  destructive change.

## Soft delete strategy

- Soft delete (`deleted_at`): `categories`, `products`, `modifier_groups`,
  `modifier_options`, `suppliers`, `supplier_bills`, `customers`, `expenses`,
  `users`, `stores`, `tenants`.
- **Never** soft delete: `orders`, `order_items`, `payments`,
  `stock_movements`, `cash_sessions`, `supplier_bill_payments`,
  `customer_debt_movements`, `audit_logs`. These are append-only ledgers.
- "Archive" in the UI maps to `active = 0`, not `deleted_at`.
