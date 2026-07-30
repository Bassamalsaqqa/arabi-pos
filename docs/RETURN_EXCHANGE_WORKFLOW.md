# Return And Exchange Workflow

Updated: 2026-07-30.

## Purpose

This document defines the production return workflow implemented in the C2
roadmap checkpoint. It separates corrections, refunds, exchanges, and inventory
disposition so financial and stock records remain explainable.

## Cashier Workflow

### Refund

1. Open Orders and find the original receipt by receipt number, item, customer,
   or date.
2. Choose Return, then select quantities.
3. Choose a disposition for each selected line.
4. Choose a structured reason and add an optional note.
5. Choose the refund payment method and complete manager approval when policy
   requires it.
6. The API recalculates the refundable amount from sale snapshots and creates a
   negative refund receipt.

### Exchange

1. Ring up the replacement product as a normal sale. This collects or returns
   the real payment difference through ordinary, already-audited checkout.
2. Find the original receipt and choose Return.
3. Select Exchange and link the completed replacement receipt.
4. Select returned quantities, dispositions, reason, and refund method.
5. Complete the return. The two receipts remain independent and are linked for
   audit and support.

This receipt-first model avoids hidden discounts and prevents an exchange from
rewriting either sale total.

## Inventory Rules

- `restock`: increase sellable stock and create a return stock movement.
- `damaged`: preserve the disposition snapshot; do not increase sellable stock.
- `waste`: preserve the disposition snapshot; do not increase sellable stock.
- `no_restock`: preserve the disposition snapshot; do not increase sellable
  stock.
- Refund quantities can never exceed the original quantity minus prior returns.

## Financial Rules

- Refund values are calculated from immutable order-item and allocated discount
  snapshots.
- Cash refunds require an open cash session and post to the drawer ledger.
- Debt refunds reduce the selected customer's outstanding debt and cannot make
  it negative.
- Card refunds remain a recorded POS method; external processor integration is
  not yet implemented.
- Replacement sales and refund receipts remain separate financial events.

## Store Credit Gate

Store credit is intentionally not simulated. A production implementation needs:

- a per-store, per-customer immutable credit ledger;
- idempotent issue and redemption entries;
- customer selection for issuance and redemption;
- checkout validation that prevents overdrawing credit;
- reversal behavior for voided or refunded redemptions;
- reporting for outstanding liability and movement history.

This is the next C2 checkpoint. Until it is complete, the UI does not offer
store credit.
