# Customer Store Credit

## Purpose

Store credit is money the business owes a customer and permits that customer to
apply to a later sale. It is a liability, not customer debt, cash, a discount,
or a loyalty point balance.

## Supported Workflow

1. A cashier returns eligible order lines and chooses `store_credit` as the
   refund method.
2. The backend creates the refund receipt and an `issue` movement atomically.
3. The customer balance is visible in Customer Accounts and in the POS customer
   selector.
4. A later checkout may use some or all of the balance, including as one leg of
   split tender. The backend creates one aggregated `redeem` movement per order.
5. Voiding that sale creates a `restore` movement for its redeemed amount.

## Financial Invariants

- Every query and write is scoped to the authenticated store.
- Issue, redeem, restore, order/payment creation, and the cached balance update
  occur inside the same database transaction.
- The customer row is locked before changing its balance.
- A customer balance can never become negative.
- New issuance and redemption require an active customer and an enabled Store
  Credit payment setting.
- Restoration is allowed for an archived customer so reversal cannot strand a
  liability.
- Each movement records its order, operator, amount, resulting balance, and
  timestamp. Movements are append-only and orders are never hard deleted.
- Customers with positive debt or store credit cannot be archived.
- No arbitrary manual credit adjustment is available in the MVP.

## Operations And Reporting

Customer Accounts shows each customer's current balance and movement history.
The page-level total is the store's outstanding store-credit liability. It must
not be counted as revenue when issued; revenue remains attached to the sale on
which credit is eventually redeemed.

Store Settings can disable new issuance/redemption. Existing balances and
history remain readable, and void restoration remains permitted because it is
the reversal of an accepted payment.

## Deployment

Deploy migration `2026_08_01_090000_create_customer_store_credit_ledger.php`
before deploying the matching frontend. The migration initializes existing
customer balances to zero and creates the immutable movement table.

## Deferred

- Controlled manager adjustments and opening-balance imports
- Expiry rules, where legally permitted
- Cross-store credit within the same tenant
- Gift cards and transferable stored value
- Dedicated general-ledger export

These need separate authorization, accounting, and audit contracts and should
not be inferred from the MVP store-credit ledger.
