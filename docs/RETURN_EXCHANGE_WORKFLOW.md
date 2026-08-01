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

## Store Credit

Store credit is a customer liability, not debt, cash, or a discount.

- A store-credit refund requires an active customer and creates one immutable
  `issue` movement tied to the refund order.
- Checkout may redeem credit as a full or split payment. The backend locks the
  customer row, rejects overdraw, creates one aggregated `redeem` movement per
  order, and updates the cached balance in the same transaction.
- Voiding a completed sale restores its redeemed amount through one `restore`
  movement. Restoration is allowed for a historically archived customer so a
  valid reversal cannot strand the liability.
- Customers with debt or positive store credit cannot be archived.
- Disabling store credit in Store Settings blocks new issuance and redemption;
  it does not erase existing balances or history.
- Customer Accounts displays each movement, current customer balance, and the
  store-wide outstanding credit liability.
- The database uniquely constrains movement type per order, while order
  idempotency and row locks prevent duplicate or concurrent balance changes.
