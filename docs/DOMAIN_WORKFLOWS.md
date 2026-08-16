# Domain Workflows

This is the operational summary for implemented business workflows. Endpoint payloads and validation details belong in `API_CONTRACT.md`; database migrations and tests are the implementation source of truth.

## POS And Cash

- A sale requires an open cash session. Cash tender must cover the total; debt requires a customer.
- Checkout recalculates totals server-side and atomically records order/payment snapshots, stock/debt effects, receipt sequence, cash events, and audit data. Retryable writes use idempotency keys.
- Holds persist complete cart snapshots and are consumed or cancelled, never silently discarded.
- Discounts capture type, value, reason, and approval. Cashier thresholds come from store settings; manager approval is scoped to one action.
- Drawer pay-ins, pay-outs, safe drops, refunds, expenses, supplier cash payments, and corrections use the append-only drawer ledger.
- Closing snapshots expected cash and variance. Blind close and variance approval follow store settings.

## Orders, Returns, And Receipts

- Order items and modifiers are immutable sale-time price/name snapshots.
- Refunds reference original order-item IDs, support partial quantities, and require reason/disposition. Only `restock` returns sellable inventory.
- Exchanges are a linked return plus a new completed sale. Store credit uses an append-only customer ledger.
- Completed orders are never hard deleted. Void/refund status and audit history remain queryable.
- Browser printing supports 58 mm and 80 mm layouts. Reprints require a reason and copy count. Hardware still requires physical certification.

## Catalog And Inventory

- Categories, products, modifiers, and options are store-scoped and archived rather than destroyed when historically referenced.
- Product import is previewed before an idempotent apply. Bulk price/cost and sold-out operations are audited.
- Tracked stock changes only through transactional movements. Prepared items may intentionally avoid finished-goods tracking.
- Stock counts move through counting, review, approval, or cancellation; approval posts variance movements once.
- Purchase orders support partial receiving, accepted/damaged/rejected quantities, cost snapshots, supplier returns, and bill linkage.
- Transfers use source/destination stores, explicit product matching, sent/received quantities, and movements at each side.

## Customers, Suppliers, And Reporting

- Customer debt and store credit are append-only ledgers; balances are derived and store-scoped.
- Supplier bills and payments are append-only. Drawer cash payments require an open session.
- Cash expenses require `cashSessionId`; non-cash expenses may omit it.
- Reports derive persisted sales, refunds, discounts, tenders, expenses, margins, cashiers, and exceptions. CSV export neutralizes spreadsheet formulas.
- Business dates use the store's configured IANA timezone while persisted
  timestamps remain UTC. Daily reports and `today` order/expense views use the
  same converted boundaries.

## Identity And Administration

- Merchant users belong to a tenant and explicit stores. Backend authorization derives store scope from the authenticated session, never request `storeId`.
- Registers identify terminals. Staff PIN switching and manager grants are time/action scoped and audited.
- Owner, manager, and cashier are fixed MVP role templates. The permissions
  matrix is read from Laravel's enforced ability definitions; store settings
  cannot enable, disable, or elevate authorization.
- Platform administrators use separate authentication to manage tenants, branches, plans, subscriptions, invoices, policy, and audit records.

## Deliberate Boundaries

No card-terminal authorization, offline financial queue, tax engine, e-invoicing, silent ESC/POS printing, ingredient recipes, kitchen display, table service, delivery, scale integration, loyalty, or gift cards are included in the current MVP.
# Online Menu And WhatsApp Request

1. Owner configures a globally unique slug, WhatsApp destination, service modes, schedule, notes, and locale in Store Settings.
2. First enable publishes the menu and locks the slug through normal owner APIs.
3. Owner controls category/product public visibility separately from POS active status; sold-out products are omitted.
4. Customer scans a general or table-specific QR, browses in Arabic RTL or English LTR, chooses valid modifiers, and builds a session-only cart.
5. Closed availability blocks handoff. Open availability composes a bounded Western-digit message and opens `wa.me`.
6. The request is not confirmed until staff replies. Staff records accepted sales through the normal POS flow; the menu never changes inventory, cash, or orders.
7. System admin controls availability per platform plan. Downgrade blocks owner mutation and public access without destroying the store's menu; upgrade restores it.
