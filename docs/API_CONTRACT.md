# Frontend API Contract

This document describes the frontend-facing contracts used by
`src/services/api/*`, `src/types/index.ts`, and the Laravel `/api/v1`
implementation. Mock mode mirrors these contracts for demos and unit tests.

## Global Rules

- All business data is scoped to a `Store` through `storeId`.
- Authenticated requests should derive `storeId` from auth/session context, not from client input.
- API responses must be JSON only, including errors.
- IDs are strings. Dates are ISO strings.
- Numeric money fields are numbers in the store currency unless explicitly documented otherwise.
- The backend must recalculate totals, line totals, balances, debt totals, and cash session totals. Reject invalid frontend totals.
- Orders are never hard deleted. Use statuses and audit fields for lifecycle changes.
- Valid order statuses are `held`, `completed`, `voided`, `refunded`, `partially_refunded`.
- Completed POS order creation requires `cashSessionId`.
- Completed POS orders must receive a human-readable sequential `receiptNumber`.
- Order items are price snapshots. They must not depend on future product or modifier price changes.
- `Payment.amount` means amount applied to the order total.
- `Payment.tenderedAmount` and `Payment.changeAmount` are cash-only and should normally be absent for card/debt.
- Debt order payment requires `customerId`.
- MVP tax behavior: no tax calculation. All prices are tax-inclusive or tax-neutral, and order totals do not calculate tax.

Suggested JSON error shape:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "cashSessionId is required",
    "details": {}
  }
}
```

## Auth

TypeScript source types: `AuthSession`, `User`, `UserRole`, `Register`

### POST `/api/v1/auth/login`

Request:

```ts
{
  companyCode: string;
  username: string;
  password: string;
}
```

Response:

```ts
AuthSession & { token: string }
```

`User` required fields:

```ts
{
  id: ID;
  storeId: ID;
  name: string;
  username: string;
  role: "owner" | "manager" | "cashier";
  active: boolean;
  createdAt: ISODate;
}
```

Invariants:

- Reject inactive users.
- Return JSON errors for invalid credentials.
- Laravel returns a Sanctum bearer token. The frontend stores it in
  `sessionStorage`; successful PIN and branch switches rotate it.

### POST `/api/v1/auth/logout`

Request: none.

Response:

```ts
{ ok: true }
```

### GET `/api/v1/auth/me`

Response:

```ts
AuthSession
```

`AuthSession.register` is the active token-bound register or `null`.

### Branch access

- `GET /api/v1/auth/stores` lists active stores the current user can access in the same company.
- `POST /api/v1/auth/select-store` with `{ storeId }` returns a fresh `AuthSession & { token }`. The old token is revoked on success.

## Registers, Staff PINs, And Approvals

TypeScript source types: `Register`, `PinUser`, `ApprovalAction`,
`ApprovalGrant`, `UserRole`, `RoleCapabilities`.

Endpoints:

- `GET /api/v1/registers` -> `Register[]`
- `POST /api/v1/registers` with `{ name, code }` -> `Register`
- `PATCH /api/v1/registers/{id}` with `{ name?, code?, active? }` -> `Register`
- `GET /api/v1/role-capabilities` -> `RoleCapabilities`
- `POST /api/v1/registers/select` with `{ registerId }` -> `Register`
- `GET /api/v1/staff/pin-users` -> `PinUser[]`
- `POST /api/v1/staff/switch` with `{ userId, pin }` ->
  `AuthSession & { token }`
- `POST /api/v1/staff/approvals` with
  `{ approverUserId, pin, action }` -> `ApprovalGrant`

Sales and holds include the displayed `expectedRegisterId` (null for an unconfigured counter). A mismatch with the token-bound register returns a validation error before posting.

Protected mutations submit an approval token through `X-Approval-Token`.

Invariants:

- Registers and staff memberships are store-scoped.
- `RoleCapabilities` contains the fixed `owner`, `manager`, and `cashier`
  templates returned from the same backend definitions used for token abilities.
  Access requires `users.manage`; the client must not invent or override grants.
- PINs are 4-6 Western digits, stored only as hashes, and never returned.
- A switch rotates the access token and preserves the selected register.
- Selecting another store clears register binding.
- Configured stores reject POS writes without an active selected register.
- Approval grants are bound to requesting user, store, register, and action;
  expire after two minutes; and can be consumed only once.
- Approval consumption and the protected write share one database transaction.
- Full threat model and rollout rules are in
  `docs/DOMAIN_WORKFLOWS.md`.

## Store Current And Settings

TypeScript source types: `Store`, `StoreSettings`, `StoreThemeSettings`, `StoreSidebarSettings`, `StoreLocale`, `PaymentMethod`

### GET `/api/v1/store`

Response:

```ts
Store
```

`Store` required fields:

```ts
{
  id: ID;
  name: string;
  currency: Currency;
}
```

Optional fields:

```ts
{
  phone?: string;
  address?: string;
  taxNumber?: string;
  businessType?: string;
  logoUrl?: string;
  settings?: StoreSettings;
  theme?: StoreThemeSettings;
  sidebar?: StoreSidebarSettings;
}
```

### PATCH `/api/v1/store`

Request:

```ts
Partial<Store>
```

Response:

```ts
Store
```

### GET `/api/v1/store/settings`

Response:

```ts
StoreSettings
```

Required settings groups:

```ts
{
  profile: StoreProfileSettings;
  appearance: StoreAppearanceSettings;
  sidebar: StoreSidebarSettings;
  currency: StoreCurrencySettings;
  localization: StoreLocalizationSettings;
  payments: StorePaymentSettings;
  receipt: StoreReceiptSettings;
  roles: StoreRoleSettings;
  presets: StorePresetSettings;
  operations: StoreOperationsSettings;
  discounts: StoreDiscountSettings;
  cashControl: StoreCashControlSettings;
}
```

### PATCH `/api/v1/store/settings`

Request:

```ts
{ settings: StoreSettings }
```

Response:

```ts
StoreSettings
```

Additional lookup endpoints:

- Currency, locale, payment-method, business-type, and category preset lists are
  frontend service constants in the MVP; they do not have network endpoints.
- GET `/api/v1/users` -> `User[]`

Invariants:

- Store settings drive theme, sidebar display, currency, language, business
  timezone, and available payment methods.
- `settings.roles` is retained only for backward-compatible settings payloads;
  it is not an authorization switch. Users, fixed role templates, PINs, and
  registers are managed through their dedicated APIs.
- `StoreLocalizationSettings.timezone` is a valid IANA timezone. It defines
  business-day boundaries; timestamps remain stored and transported in UTC.
- Do not trust client-sent `storeId`; infer it from authenticated context.

## Categories

TypeScript source type: `Category`

Required fields:

```ts
{
  id: ID;
  storeId: ID;
  name: string;
  sortOrder: number;
  active: boolean;
}
```

Optional fields:

```ts
{ color?: string }
```

Endpoints:

- GET `/api/v1/categories` -> `Category[]`
- GET `/api/v1/categories/colors` -> `string[]`
- POST `/api/v1/categories`
- PATCH `/api/v1/categories/{id}`
- DELETE `/api/v1/categories/{id}` -> audited deactivation, not hard deletion

Create request:

```ts
Omit<Category, "id" | "storeId">
```

Update request:

```ts
Partial<Category>
```

Invariants:

- Categories are store-scoped.
- `sortOrder` controls display order.
- Categories must not be hard deleted after products or orders may reference them. Deactivation sets `active = false`.

## Products

Catalog localization fields are optional: categories, products, modifier groups, and modifier options may return `nameAr`; products may also return `description` and `descriptionAr`. `name` remains the required canonical fallback. Clients select localized display text by UI locale and must tolerate missing translations.

TypeScript source type: `Product`

Required fields:

```ts
{
  id: ID;
  storeId: ID;
  categoryId: ID;
  name: string;
  price: number;
  active: boolean;
  soldOut?: boolean;
  modifierGroupIds: ID[];
}
```

Optional fields:

```ts
{
  cost?: number;
  sku?: string;
  imageUrl?: string;
}
```

Endpoints:

- GET `/api/v1/products?categoryId={id}&search={query}` -> `Product[]`
- POST `/api/v1/products`
- PATCH `/api/v1/products/{id}`
- POST `/api/v1/products/{id}/archive`
- POST `/api/v1/products/{id}/restore`
- POST `/api/v1/products/import/preview`
- POST `/api/v1/products/import/apply`
- PATCH `/api/v1/products/bulk`

Create request:

```ts
Omit<Product, "id" | "storeId">
```

Update request:

```ts
Partial<Product>
```

Invariants:

- Creation, duplication, bulk edits and manual movements require Idempotency-Key. Replays return the recorded target. A product edit cannot replace the live balance.
- Send signed restock, waste, damage or correction deltas to the stock-movements endpoint. Pieces and boxes use whole units. Kilograms and liters support three decimal places.
- Find-by-code with matches=1 returns all active SKU and barcode matches. Require a cashier choice when several products match.
- Product prices are mutable catalog prices.
- Completed order items must snapshot `name`, `unitPrice`, and modifier prices at sale time.
- Products must not be hard deleted after orders may reference them. Deactivation sets `active = false`.
- `soldOut` is a temporary availability override and never changes inventory.
- Checkout rejects inactive and sold-out products even if the client sends them.
- Catalog import leaves existing stock balances, tracking, units, recipes and modifier links alone. Optional openingQty creates a linked movement only for new tracked items.
- Preview accepts up to 1,000 mapped rows. Create is the default policy. Update requires matching codes. Blanks preserve existing values. Apply rechecks the previewId under a store lock and commits the whole batch once. Repeat a preview with its Idempotency-Key to resolve a lost response.

## Modifier Groups And Options

TypeScript source types: `ModifierGroup`, `ModifierOption`, `ModifierSelectionType`

`ModifierGroup` required fields:

```ts
{
  id: ID;
  storeId: ID;
  name: string;
  selectionType: "single" | "multiple";
  required: boolean;
  options: ModifierOption[];
}
```

`ModifierGroup` optional fields:

```ts
{
  minSelect?: number;
  maxSelect?: number;
}
```

`ModifierOption` required fields:

```ts
{
  id: ID;
  groupId: ID;
  name: string;
  priceDelta: number;
}
```

Endpoints:

- GET `/api/v1/modifier-groups` -> `ModifierGroup[]`
- GET `/api/v1/modifier-groups?ids=id1,id2` -> `ModifierGroup[]`
- POST `/api/v1/modifier-groups`
- PATCH `/api/v1/modifier-groups/{id}`
- DELETE `/api/v1/modifier-groups/{id}` -> audited deactivation, not hard deletion
- POST `/api/v1/modifier-groups/{groupId}/options`
- DELETE `/api/v1/modifier-groups/{groupId}/options/{optionId}` -> audited deactivation, not hard deletion

Create group request:

```ts
Omit<ModifierGroup, "id" | "storeId" | "options"> & {
  options?: Omit<ModifierOption, "id" | "groupId">[];
}
```

Add option request:

```ts
Omit<ModifierOption, "id" | "groupId">
```

Invariants:

- Modifier groups are store-scoped.
- Options belong to a group.
- Order item modifiers must snapshot `name` and `priceDelta`.
- Modifier groups/options must not be hard deleted after orders may reference them. Prefer deactivation or archival flags.

## Cash Sessions

TypeScript source type: `CashSession`

Required fields:

```ts
{
  id: ID;
  storeId: ID;
  openedByUserId: ID;
  openedAt: ISODate;
  openingFloat: number;
  status: "open" | "closed";
}
```

Optional fields:

```ts
{
  closedAt?: ISODate;
  closingAmount?: number;
  expectedCash?: number;
  difference?: number;
  notes?: string;
  denominationCounts?: Array<{ value: number; count: number }>;
  closingMethod?: "amount" | "denominations";
  varianceReason?: string;
  closeApprovedByUserId?: ID;
}
```

Endpoints:

- GET `/api/v1/cash-sessions/current` -> `CashSession | null`
- GET `/api/v1/cash-sessions` -> `CashSession[]`
- POST `/api/v1/cash-sessions`
- POST `/api/v1/cash-sessions/{id}/close`
- GET `/api/v1/cash-sessions/{id}/stats`
- GET `/api/v1/cash-sessions/{id}/events`
- POST `/api/v1/cash-sessions/{id}/events`
- GET `/api/v1/cash-sessions/{id}/report`

Open request:

```ts
{
  openingFloat: number;
  openedByUserId: string;
  notes?: string;
}
```

Close request:

```ts
{
  closingAmount?: number;
  denominations?: Array<{ value: number; count: number }>;
  varianceReason?: string;
  notes?: string;
}
```

Stats response:

```ts
{
  orders: number;
  totalSales: number;
  cashSales: number;
  cardSales: number;
  debtSales: number;
  expenses: number;
  expectedCash: number | null;
  movementCount: number;
  blindClose: boolean;
} | null
```

`expectedCash` is the signed sum of append-only drawer events. It is `null`
while an open session uses blind close. Manual `pay_in`, `pay_out`,
`safe_drop`, and `correction` events require a reason and
`Idempotency-Key`. See `docs/DOMAIN_WORKFLOWS.md`.

Invariants:

- Completed POS orders require an open cash session and explicit `cashSessionId`.
- Only one open cash session per store should be allowed.
- The drawer ledger sums opening float and signed cash events once.

## Held Orders

TypeScript source types: `HeldOrder`, `HeldOrderStatus`,
`CreateHeldOrderInput`

Endpoints:

- GET `/api/v1/held-orders` -> active `HeldOrder[]`
- POST `/api/v1/held-orders` -> `HeldOrder`
- GET /api/v1/held-orders?page=true&cursor=… returns 25 active tickets and nextCursor.
- POST /api/v1/held-orders/{id}/claim reserves the ticket by operator, register and Idempotency-Key. Reuse the same key after a lost response.
- POST /api/v1/held-orders/{id}/release needs claimId and confirmedUnpaid. Send the original claimKey or a supervisor reason with pos.void. There is no timed release.
- POST `/api/v1/held-orders/{id}/cancel` -> cancelled `HeldOrder`

Creation request:

```ts
{
  items: Array<{
    productId: ID;
    quantity: number;
    modifiers: Array<{ groupId: ID; optionId: ID }>;
    discount?: DiscountInput;
  }>;
  orderDiscount?: DiscountInput;
  paymentMethod: "cash" | "card" | "debt" | "store_credit";
  customerId?: ID;
  note?: string;
}
```

Invariants:

- Held orders are store-scoped structured cart snapshots, separate from
  completed financial orders.
- Holding does not allocate a receipt number, write payments, change stock,
  affect debt, or require an open cash session.
- The server validates current products/modifiers and recalculates snapshot
  totals when the ticket is held.
- Holds contain no tender. Recorded payments stay on the device until resolved.
- Checkout validates heldOrderId and heldClaimKey and consumes both in the sale transaction.
- Cancel and consume are lifecycle transitions; records are never hard deleted.
- Final checkout still recalculates against the live catalog. Held prices are
  operator-facing snapshots, not authority for a later sale.

## Orders

TypeScript source types: `Order`, `OrderItem`, `OrderItemModifier`, `OrderStatus`, `CreateOrderInput`

`Order` required fields:

```ts
{
  id: ID;
  storeId: ID;
  receiptNumber: string;
  cashierId: ID;
  items: OrderItem[];
  subtotal: number;
  discount: number; // server-calculated snapshot
  orderDiscount?: DiscountInput;
  total: number;
  payments: Payment[];
  status: "held" | "completed" | "voided" | "refunded" | "partially_refunded";
  createdAt: ISODate;
}
```

`Order` optional fields:

```ts
{
  cashSessionId?: ID;
  customerId?: ID;
  discountApprovedByUserId?: ID;
  note?: string;
}
```

Completed POS order creation request:

```ts
{
  cashierId: string;
  cashSessionId: string;
  items: Array<Omit<OrderItem, "id" | "lineTotal"> & { lineTotal?: number }>;
  orderDiscount?: DiscountInput;
  payments: Array<Omit<Payment, "id">>;
  customerId?: string;
  note?: string;
}
```

Endpoints:

- GET `/api/v1/orders?today=true&limit=10` -> `Order[]`
- POST `/api/v1/orders` -> `Order` (requires `Idempotency-Key` header)
- GET `/api/v1/orders/{id}` -> `Order`
- GET `/api/v1/orders/{id}/refunded-by-item` -> `Record<OrderItemId, number>`
- POST `/api/v1/orders/refunds` -> refund `Order` (requires `Idempotency-Key` header)
- POST `/api/v1/orders/{id}/void` -> voided `Order`
- POST `/api/v1/orders/{id}/reprints` -> `{ recorded: true }`

Refund request:

```ts
{
  originalOrderId: ID;
  cashSessionId: ID;
  lines: Array<{
    orderItemId: ID;
    quantity: number;
    disposition: "restock" | "damaged" | "waste" | "no_restock";
  }>;
  refundMethod: "cash" | "card" | "debt" | "store_credit";
  customerId?: ID;
  reasonCode: "changed_mind" | "wrong_item" | "damaged" | "defective" | "quality" | "other";
  mode: "refund" | "exchange";
  exchangeOrderId?: ID; // required for exchange
  reason?: string;
  note?: string;
}
```

`OrderItem` snapshot required fields:

```ts
{
  id: ID;
  productId: ID;
  name: string;
  unitPrice: number;
  quantity: number;
  modifiers: OrderItemModifier[];
  lineTotal: number;
  discount?: DiscountInput;
  lineDiscount: number;
  orderDiscountShare: number;
}
```

`OrderItemModifier` snapshot required fields:

```ts
{
  groupId: ID;
  optionId: ID;
  name: string;
  priceDelta: number;
}
```

Invariants:

- Completed POS order creation requires `cashSessionId`.
- Completed POS orders must receive a per-store sequential human-readable `receiptNumber`. The mock API uses `R-000001` style local sequencing; Laravel must enforce per-store uniqueness and sequencing transactionally.
- Backend must verify `cashSessionId` belongs to the current store and is open.
- Backend must recalculate:
  - each `lineTotal = (unitPrice + sum(modifier.priceDelta)) * quantity`
  - `subtotal = sum(lineTotal)`
  - line discounts from each server-calculated gross line
  - order discount from the subtotal remaining after line discounts
  - exact proportional `orderDiscountShare` allocation to line snapshots
  - `total = subtotal - sum(lineDiscount) - order discount`
  - payment applied amounts against `total`
- MVP tax behavior is tax-inclusive/tax-neutral. Do not calculate or add tax fields to order totals yet.
- Never hard delete orders.
- Use `voided`, not `void`.
- Order item `name`, `unitPrice`, modifier `name`, modifier `priceDelta`, and `lineTotal` are sale-time snapshots.
- Refund amount is calculated from the original line snapshot after its allocated
  order discount. Clients cannot supply refund prices or totals.
- Every return records a structured reason code and each returned line records
  its inventory disposition. Only `restock` increases sellable stock;
  `damaged`, `waste`, and `no_restock` preserve the return snapshot without
  increasing available quantity.
- An exchange is represented by a refund order with `returnMode = "exchange"`
  linked through `exchangeOrderId` to a distinct completed replacement sale in
  the same store. A replacement sale can be linked once. The replacement sale
  is rung up first so both financial legs retain independent receipts,
  payments, stock movements, and totals.
- Store-credit refunds require an active customer and issue customer credit in
  the same transaction as the refund receipt. Store credit is a liability and
  must never be represented as debt or discount.
- Discount reasons are mandatory. `other` requires a note. Valid reason codes
  are `promotion`, `loyalty`, `complaint`, `damaged`, `staff`, and `other`.
- Cashier discounts above `settings.discounts.cashierMaxPercent` require a
  single-use manager approval. The approving user is snapshot on the order.
- A completed order can only be voided while its original cash session is open.
  Otherwise use a refund. Void and refund operations restore tracked inventory
  and reverse customer debt where applicable.

## Payments

TypeScript source types: `Payment`, `PaymentMethod`

Required fields:

```ts
{
  id: ID;
  method: "cash" | "card" | "debt" | "store_credit";
  amount: number;
}
```

Optional fields:

```ts
{
  tenderedAmount?: number;
  changeAmount?: number;
  customerId?: ID;
}
```

Payment is embedded in `Order.payments`. There is no standalone payment endpoint in the current frontend contract.

Invariants:

- `amount` is the amount applied to the order total.
- For cash:
  - `tenderedAmount` is amount handed over by the customer.
  - `changeAmount` is amount returned to the customer.
  - `tenderedAmount >= amount`.
  - `changeAmount = tenderedAmount - amount`.
- For card, debt, and store credit, `tenderedAmount` and `changeAmount` should be absent.
- Debt payment requires `customerId`.
- Store-credit payment requires `customerId`, cannot exceed the locked customer
  balance, and creates one aggregated immutable redemption movement per order.
- Voiding a sale restores redeemed store credit through an immutable movement.
- Historical receipt printing must first record a store-scoped
  `receipt.reprint_requested` audit event with a structured reason, operator, receipt,
  copy count, IP address, and user agent. `other` requires a note.

## Customers And Customer Debts

TypeScript source types: `Customer`, `CustomerDebt`, `CustomerDebtType`,
`CustomerStoreCreditMovement`

`Customer` required fields:

```ts
{
  id: ID;
  storeId: ID;
  name: string;
  totalDebt: number;
  storeCreditBalance: number;
  paymentTermsDays: number;
  active: boolean;
}
```

`Customer` optional fields:

```ts
{
  phone?: string;
  email?: string;
  address?: string;
  note?: string;
  creditLimit?: number;
  aging?: {
    current: number;
    days1To30: number;
    days31To60: number;
    days61Plus: number;
    overdue: number;
  };
  createdAt?: ISODate;
}
```

`CustomerDebt` required fields:

```ts
{
  id: ID;
  storeId: ID;
  customerId: ID;
  customerName: string;
  type: "charge" | "payment";
  amount: number;
  createdAt: ISODate;
}
```

`CustomerDebt` optional fields:

```ts
{
  orderId?: ID;
  balanceAfter?: number;
  referenceNumber?: string;
  dueAt?: ISODate;
  note?: string;
}
```

Endpoints:

- GET `/api/v1/customers?search=&includeArchived=1` -> `Customer[]`
- POST `/api/v1/customers` -> `Customer`
- GET `/api/v1/customers/{customerId}` -> `{ customer, movements, orders }`
- PATCH `/api/v1/customers/{customerId}` -> `Customer`
- POST `/api/v1/customers/{customerId}/archive` -> `Customer`
- POST `/api/v1/customers/{customerId}/restore` -> `Customer`
- GET `/api/v1/customers/{customerId}/debts` -> `CustomerDebt[]`
- POST `/api/v1/customers/{customerId}/payments` -> `CustomerDebt` (requires `Idempotency-Key` header)
- GET `/api/v1/customers/total-outstanding` -> `number`

Create customer request:

```ts
{
  name: string;
  paymentTermsDays: number;
  phone?: string;
  email?: string;
  address?: string;
  note?: string;
  creditLimit?: number; // omitted/null means unlimited
}
```

`CustomerStoreCreditMovement` required fields:

```ts
{
  id: ID;
  storeId: ID;
  customerId: ID;
  orderId: ID;
  type: "issue" | "redeem" | "restore";
  amount: number;
  balanceAfter: number;
  createdAt: ISODate;
}
```

The customer account response includes `storeCreditMovements` alongside debt
movements and orders. Store-credit movements are created only by order refund,
checkout, and void workflows; there is no arbitrary balance-adjustment endpoint
in the MVP.

Record payment request:

```ts
{
  amount: number;
  note?: string;
}
```

Invariants:

- Debt order creation should add a `CustomerDebt` charge and increase `Customer.totalDebt`.
- Debt payment records reduce `Customer.totalDebt`, never below zero.
- Backend should recalculate customer debt totals from ledger entries or maintain them transactionally.
- Debt collection retries with the same idempotency key and payload return the
  original movement without reducing the balance twice.
- Debt checkout requires an active selected-store customer and rejects a
  resulting balance above a configured credit limit.
- A debt charge snapshots its due date from payment terms at sale time.
- Aging allocates collections to oldest charges first. Missing historical due
  dates are current, not overdue.
- Customer collections receive a sequential per-store `CP-000001` reference.
- Customers with outstanding debt cannot be archived. Archive is reversible
  and never deletes account history.

## Expenses

TypeScript source type: `Expense`

Expense payment method:

```ts
"cash" | "card" | "transfer" | "other"
```

Required fields:

```ts
{
  id: ID;
  storeId: ID;
  category: string;
  amount: number;
  paymentMethod: "cash" | "card" | "transfer" | "other";
  createdAt: ISODate;
  createdByUserId: ID;
}
```

Optional fields:

```ts
{
  cashSessionId?: ID;
  note?: string;
}
```

Endpoints:

- GET `/api/v1/expenses?today=true` -> `Expense[]`
- POST `/api/v1/expenses` -> `Expense`
- DELETE `/api/v1/expenses/{id}` -> `{ ok: true }` (audited soft removal)

Create request:

```ts
Omit<Expense, "id" | "storeId" | "createdAt" | "cashSessionId"> & {
  cashSessionId?: string;
}
```

Invariants:

- Expenses are store-scoped.
- If `paymentMethod = "cash"`, `cashSessionId` is required and must point to an open session in the current store.
- If `paymentMethod` is `card`, `transfer`, or `other`, `cashSessionId` may be omitted.
- Expenses are soft removed and the action is audited. A cash expense cannot be
  removed after its cash session is closed.

## Supplier Bills

TypeScript source types: `Supplier`, `SupplierBill`, `SupplierBillPayment`

`Supplier` required fields:

```ts
{
  id: ID;
  storeId: ID;
  name: string;
}
```

`Supplier` optional fields:

```ts
{
  phone?: string;
  note?: string;
}
```

`SupplierBill` required fields:

```ts
{
  id: ID;
  storeId: ID;
  supplierId: ID;
  supplierName: string;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  createdAt: ISODate;
  status: "unpaid" | "partial" | "paid";
  payments: SupplierBillPayment[];
}
```

`SupplierBill` optional fields:

```ts
{
  invoiceNumber?: string;
  dueDate?: ISODate;
  note?: string;
}
```

`SupplierBillPayment` required fields:

```ts
{
  id: ID;
  billId: ID;
  amount: number;
  paidAt: ISODate;
  method: "cash" | "card" | "transfer";
}
```

Optional payment fields:

```ts
{ note?: string }
```

Endpoints:

- GET `/api/v1/suppliers` -> `Supplier[]`
- POST `/api/v1/suppliers` -> `Supplier`
- GET `/api/v1/suppliers/{id}` -> `Supplier`
- PATCH `/api/v1/suppliers/{id}` -> `Supplier`
- GET `/api/v1/supplier-bills?supplierId={id}` -> `SupplierBill[]`
- POST `/api/v1/supplier-bills` -> `SupplierBill`
- POST `/api/v1/supplier-bills/{billId}/payments` -> `SupplierBill` (requires `Idempotency-Key` header)

Create supplier request:

```ts
Omit<Supplier, "id" | "storeId">
```

Create bill request:

```ts
{
  supplierId: string;
  supplierName: string;
  invoiceNumber?: string;
  totalAmount: number;
  dueDate?: string;
  note?: string;
}
```

Pay bill request:

```ts
{
  amount: number;
  method: "cash" | "card" | "transfer";
  cashSessionId?: ID;
  note?: string;
}
```

Invariants:

- Backend must recalculate `paidAmount`, `remainingAmount`, and `status`.
- Supplier bills are store-scoped.
- Cash payments require `cashSessionId` for the current store's open session;
  non-cash payments discard it.
- Bill payments are append-only and idempotent. They cannot exceed the locked
  remaining bill balance.

## Reports

TypeScript source types: `DailySalesSummary`, `SalesRangeReport`,
`ReportSummary`, and `ReportException`

Endpoint:

- GET `/api/v1/reports/daily?date=YYYY-MM-DD` -> `DailySalesSummary`
- GET `/api/v1/reports/daily.csv?date=YYYY-MM-DD` -> `{ filename: string; content: string }`
- GET `/api/v1/reports/range?from=YYYY-MM-DD&to=YYYY-MM-DD` -> `SalesRangeReport`
- GET `/api/v1/reports/range.csv?from=YYYY-MM-DD&to=YYYY-MM-DD` ->
  `{ filename: string; content: string }`

Response:

```ts
{
  date: ISODate;
  totalSales: number;
  totalOrders: number;
  totalCash: number;
  totalCard: number;
  totalDebt: number;
  totalDiscount: number;
  totalExpenses: number;
  estimatedProfit: number;
  topProducts: Array<{
    productId: ID;
    name: string;
    quantity: number;
    total: number;
  }>;
}
```

Invariants:

- Reports are store-scoped.
- `YYYY-MM-DD` report parameters are calendar dates in the authenticated
  store's configured IANA timezone. The backend converts local day boundaries
  to UTC before querying timestamps. When `date` is omitted, the backend uses
  the store's current local date rather than the browser or server date.
- Backend derives report values from persisted orders, payments, expenses, and
  immutable sale-time snapshots. It never accepts client-computed report totals.
- Range requests are inclusive, require `from <= to`, and are limited to 366
  calendar days.
- Range comparison uses the immediately preceding period with the same number
  of calendar days. A percentage change is `null` when the previous value is
  zero and the current value is non-zero.
- `netSales` and payment/product/category breakdowns include completed sales
  and negative refund orders. Voided orders are excluded from financial totals
  and reported separately.
- Estimated profit uses sale-time item cost snapshots, allocated order
  discounts, refunds, and expenses. Catalog edits cannot change old reports.
- Product names, category names, and cashier names are report snapshots.
  Historical nullable category/cashier snapshots use stable fallback labels.
- The exception inbox contains current negative stock and outstanding customer
  debt, period cash variances/high discounts/refunds, overdue supplier bills,
  and unresolved integration incidents.
- Customer debt is deliberately called `customer_debt`, not overdue debt:
  the MVP customer ledger has no due-date contract.
- CSV output includes a UTF-8 BOM and neutralizes spreadsheet formula prefixes
  in all user-controlled cells.

## Stock Counts

TypeScript source types: `StockCount`, `StockCountItem`, `StockCountStatus`.

Lifecycle invariants are summarized in `docs/DOMAIN_WORKFLOWS.md`. Count documents
and line snapshots are store scoped and never hard deleted. Expected quantity
is frozen at creation, all lines require a non-negative physical count, and
approval transactionally posts each non-zero variance exactly once to
`stock_movements`. The backend rejects foreign-store product or line IDs.

## Purchase Orders And Receiving

TypeScript source types: `PurchaseOrder`, `PurchaseOrderItem`,
`PurchaseReceipt`, `PurchaseReceiptItem`, `SupplierReturn`,
`SupplierReturnItem`.

Endpoints:

- `GET /api/v1/purchase-orders`
- `POST /api/v1/purchase-orders`
- `PATCH /api/v1/purchase-orders/{id}` for drafts only
- `POST /api/v1/purchase-orders/{id}/send`
- `POST /api/v1/purchase-orders/{id}/cancel`
- `POST /api/v1/purchase-orders/{id}/receipts`
- `POST /api/v1/purchase-orders/{id}/returns`

Receipt and return writes require `Idempotency-Key`. Receipt items contain
accepted, damaged, rejected, backordered, and actual unit-cost values. Only
accepted quantity increases stock. Optional supplier bills link to a specific
order and receipt; ordered, received, and billed quantities remain separate
facts. Supplier returns cannot exceed net accepted quantity and post immutable
negative stock movements.

## Inventory Transfers

TypeScript source types: `InventoryTransfer`, `InventoryTransferItem`,
`InventoryTransferReceipt`, `InventoryTransferStatus`.

Endpoints:

- `GET /api/v1/inventory-transfers`
- `POST /api/v1/inventory-transfers`
- `PATCH /api/v1/inventory-transfers/{id}` for source-store drafts only
- `POST /api/v1/inventory-transfers/{id}/send` from the source store
- `POST /api/v1/inventory-transfers/{id}/receipts` from the destination store
- `POST /api/v1/inventory-transfers/{id}/cancel` for source-store drafts only

Draft request:

```ts
{
  destinationStoreId: string;
  note?: string;
  items: Array<{ productId: string; quantity: number }>;
}
```

Receipt request:

```ts
{
  note?: string;
  items: Array<{ itemId: string; quantity: number }>;
}
```

Receipt requests require `Idempotency-Key`. Responses return source and
destination store identities, direction relative to the selected store,
lifecycle timestamps, line snapshots, destination match state, sent/received
quantities, and receipt history.

Important invariants:

- source and destination are different accessible stores in the authenticated
  tenant;
- only active stock-tracked source products can be transferred;
- every line must have an active stock-tracked destination SKU/barcode match
  before dispatch;
- dispatch posts source `transfer_out`; receipts post destination `transfer_in`;
- receipt quantity cannot exceed sent quantity still in transit;
- sent transfers cannot be cancelled or edited;
- transfer/receipt history is append-only and never hard deleted.

## Known Contract Boundaries

- Held tickets are a separate `HeldOrder` resource. Completed `Order` creation
  always requires `cashSessionId`; held-ticket creation has no payment or stock
  effect and does not require a cash session.
- Card tender records bookkeeping only; external terminal authorization details
  are not modeled.
- Browser receipt layout and settings are implemented, but jurisdiction-specific
  fiscal receipt compliance and e-invoicing remain outside the MVP contract.
# Public Online Menu

TypeScript owner type: `StoreOnlineMenu` in `src/types/index.ts`.

Authenticated owner endpoints:

```text
GET   /api/v1/store/online-menu
PATCH /api/v1/store/online-menu
```

`PATCH` requires `settings.manage`. Required publication fields are `slug`, `enabled`, `defaultLocale`, `timezone`, `serviceModes`, `appearance`, `schedule`, and `availabilityOverride`; enabling also requires an E.164 WhatsApp number without `+`. A slug becomes immutable after first publication. `appearance` contains `primary`, `accent`, `background`, `surface`, and `text`, each as a six-digit hex color. It is store-scoped and never changes another shop.

The response includes `available`, derived from the authenticated tenant's active platform-plan `capabilities.onlineMenu`. `PATCH` returns 403 when unavailable. Public access returns 404 when unavailable, while stored configuration remains intact.

Anonymous endpoint:

```text
GET /api/v1/public/menu/{slug}
```

Response `data` contains public store identity/theme, language and WhatsApp configuration, availability, and category-contained products/modifiers. Menu appearance defaults to the store primary/accent theme when no menu-specific colors have been saved. It excludes tenant/store identifiers, users, cost, margin, SKU/barcode, stock quantities, sessions, and internal settings. Disabled menus and suspended tenants return JSON 404. Responses carry a short public cache policy and ETag. This endpoint never creates an order; WhatsApp handoff is an unconfirmed request.
