# Global Small-Business POS Benchmark

Last reviewed: 2026-07-23.

## Purpose

This benchmark compares Arabi POS with representative global and regional POS
products, including Square, Shopify POS, Lightspeed, Toast, Foodics, Poster,
SumUp, and Loyverse. It is not practical to enumerate every POS product in the
world. These products cover the important patterns used by small retail,
quick-service food, cafes, bakeries, kiosks, and pizzerias.

The target is not maximum feature count. The target is a fast core workflow,
strong money and stock controls, and optional industry capabilities that remain
hidden until a store enables them.

## Product Principle

Use progressive capability:

- Every store gets checkout, cash control, catalog, stock, customers, expenses,
  suppliers, reports, and audit.
- Retail stores may enable variants, barcode labels, stock counts, purchase
  orders, transfers, exchanges, and weighted items.
- Food stores may enable order types, recipes, waste, kitchen tickets, prep
  status, combos, and scheduled availability.
- Table-service, delivery, loyalty, payroll, ecommerce, and accounting
  integrations remain optional modules.

Do not place disabled modules in the cashier's primary workflow.

## Workflow Standard

### 1. Start Shift

Target flow:

1. Cashier enters a PIN.
2. App confirms store, register, user, connectivity, and printer state.
3. Cashier enters opening cash.
4. POS opens directly to the selling screen.

Required improvements:

- Register/device identity and a short cashier PIN flow.
- A preflight indicator for API, printer, and cash-session readiness.
- Manager approval for reopening or correcting a drawer.

### 2. Normal Sale

Target flow:

1. Scan or tap an item.
2. Required options appear immediately; optional options stay secondary.
3. Cart remains visible.
4. Cashier chooses payment.
5. Cash quick-tender or integrated card confirmation completes the sale.
6. Receipt prints automatically according to store settings.

Design goal: common cash sales should require no navigation and very few taps.

Required improvements:

- Favorite/customizable product grid and recently used items.
- Percentage, line, automatic, and manager-controlled discounts.
- Order notes and line notes.
- Configurable auto-print and receipt destination.
- Keyboard shortcuts and scanner-focused behavior for counter PCs.
- Explicit success state that immediately prepares the next sale.

### 3. Food Preparation

Target flow:

1. Cashier selects takeaway, dine-in, pickup, or delivery.
2. Required modifier groups guide the cashier in preparation order.
3. Sale sends a snapshot ticket to the correct preparation station.
4. Kitchen advances `new -> preparing -> ready`.
5. Cashier sees ready orders and hands them off.

Required improvements:

- Durable open/held orders on the server.
- Order type, promised time, customer/name/number, and item notes.
- Separate POS, receipt, and kitchen item names.
- Required modifier sequencing, defaults, min/max selection, quantities, and
  instructions such as no, extra, light, or on-side.
- Prep stations, kitchen ticket printing or a simple KDS, ticket age, and
  ready/completed status.
- Sold-out and limited-quantity controls visible immediately at POS.

### 4. Return Or Correction

Target flow:

1. Find the receipt by number, barcode, customer, or date.
2. Select items and quantities.
3. Choose reason.
4. Require manager PIN when policy requires it.
5. Refund, exchange, or issue store credit.
6. Update stock and audit automatically.

Required improvements:

- Exchange and store-credit workflows.
- Searchable reason codes and condition/restock choice.
- Manager approval without requiring the manager to take over the session.
- Clear distinction between void-before-settlement and refund-after-sale.

### 5. Receive And Count Stock

Target receiving flow:

1. Open a purchase order.
2. Scan received products.
3. Record received, damaged, rejected, and backordered quantities.
4. Confirm supplier cost changes.
5. Post stock and supplier liability together.

Target count flow:

1. Start a full or cycle count.
2. Freeze the expected snapshot while sales continue safely.
3. Scan or enter actual quantities.
4. Review variance and value.
5. Manager approves the ledger adjustment.

Required improvements:

- Purchase orders distinct from supplier invoices.
- Partial receiving and supplier returns.
- Full and cycle stock counts.
- Reorder suggestions based on threshold and recent sales.
- Barcode-label printing and bulk catalog import.

### 6. Close Shift

Target flow:

1. Resolve held/open orders and pending payments.
2. Record drawer pay-ins, pay-outs, and safe drops.
3. Cashier counts denominations without seeing expected cash when blind close is
   enabled.
4. App shows variance only after submission.
5. Manager approves material variance.
6. App prints or stores a shift report and locks the session.

Required improvements:

- Cash pay-in, pay-out, safe-drop, and reason workflows.
- Optional denomination counter and blind close.
- Configurable close requirements and variance threshold approval.
- Shift report covering sales, refunds, discounts, expenses, debt, and drawer
  movements.

### 7. Owner Daily Review

The owner should answer these questions in under one minute:

- How much did we sell today, and by payment method?
- What was gross profit, not just revenue?
- Did every drawer reconcile?
- What was refunded, voided, discounted, or manually adjusted, and by whom?
- What is low, out of stock, wasted, or unexpectedly shrinking?
- What debt is due and which supplier bills are overdue?
- Which products, categories, and hours performed best or worst?

Required improvements:

- Date-range comparison and drill-down reports.
- Exception inbox for cash variance, negative stock, high discounts, refunds,
  overdue debt, overdue supplier bills, and failed integrations.
- Product mix, hourly sales, margin, waste, inventory valuation, aging, and
  staff-action reports.
- Scheduled email/export can follow after the reports are stable.

## Ranked Missing Capabilities

### Tier A: Build Next

These are high-value and broadly useful without bloating the app:

1. Server-persisted open/held orders.
2. Register identity, cashier PIN switching, and manager approval prompts.
3. Percentage/line discounts, reason codes, and limits.
4. Cash pay-in/pay-out/safe-drop plus blind close and variance approval.
5. Date-range reports with exception drill-down.
6. Stock count sessions and variance posting.
7. Purchase orders with partial receiving.
8. Customer edit/search/history, debt aging, and credit limits.
9. Receipt settings, reliable auto-print, reprint tracking, and hardware status.
10. Business-profile feature flags and role-based home screens.

### Tier B: Food Profile

1. Order types and promised times.
2. Kitchen tickets/KDS with preparation status.
3. Recipe and ingredient depletion.
4. Waste, spoilage, staff meal, and production adjustments.
5. Better modifier rules and kitchen-specific names.
6. Combos/meals, sold-out state, and scheduled menus.

### Tier C: Retail Profile

1. Product variants with independent SKU, barcode, cost, price, and stock.
2. Exchanges and store credit.
3. Weighted/open-price items and units of measure.
4. Barcode labels and CSV import/export.
5. Stock transfers and supplier returns.
6. Expiry/batch tracking only for merchants that need it.

### Tier D: Optional Growth

- Loyalty and simple punch-card rewards.
- Gift cards.
- Customer display and order-ready notifications.
- Online ordering or QR menu.
- Delivery dispatch and integrations.
- Time clock and labor reporting.
- Payment-terminal integration.
- Accounting export/integration.

These should not delay a reliable core POS.

## Features To Avoid In The Core

Do not build these into the default small-store experience:

- Full payroll or general-ledger accounting.
- Complex warehouse planning.
- Full-service restaurant table maps and coursing for every merchant.
- Marketing automation suites.
- AI recommendations before reporting data is reliable.
- A generic marketplace before stable APIs and support processes exist.
- Offline card authorization without a certified payment provider.

Integrate or add optional modules later instead.

## Differentiators Arabi POS Can Win On

1. Excellent native Arabic RTL and English LTR with Western digits.
2. Very fast cash-first checkout for regional kiosks and food counters.
3. Debt/customer-account workflow designed as a first-class capability.
4. Clear daily cash and supplier control without accounting complexity.
5. One interface that changes by business profile instead of exposing every
   industry feature.
6. Transparent audit history for every sensitive correction.
7. Easy browser deployment on affordable infrastructure.

## Source Benchmarks

- Square POS and restaurant feature matrix:
  https://squareup.com/us/en/point-of-sale/software/pricing
- Square close-of-day workflow:
  https://squareup.com/help/us/en/article/6594-end-of-day-reporting-with-square-for-restaurants
- Shopify POS feature matrix:
  https://www.shopify.com/pos/features
- Shopify POS permissions and manager approvals:
  https://help.shopify.com/en/manual/your-account/users/roles/permissions/pos-permissions
- Shopify offline behavior:
  https://help.shopify.com/en/manual/sell-in-person/shopify-pos/selling-offline/offline-features
- Lightspeed Retail features:
  https://www.lightspeedhq.com/pos/retail/features/
- Toast modifier workflow:
  https://central.toasttab.com/articles/Knowledge/Advanced-Modifier-Configuration
- Toast kitchen timing:
  https://central.toasttab.com/articles/Knowledge/Item-Fire-by-Prep-Time
- Foodics restaurant-management features:
  https://www.foodics.com/rms-features/
- Poster small-business feature matrix:
  https://joinposter.com/en/pricing-retail

These sources establish common patterns. They do not imply that every feature
belongs in Arabi POS.
