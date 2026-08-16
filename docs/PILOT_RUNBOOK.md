# Controlled Store Pilot

Use this runbook only after every prerequisite marked before-pilot in
`PRODUCTION_CHECKLIST.md` passes. The objective is seven consecutive operating
days with traceable opening, trading, closing, and reconciliation evidence.

## Before Day One

1. Rotate setup credentials and record named primary/backup incident owners.
2. Prove external monitoring alerts and one off-host backup restore.
3. Certify the actual tablet, scanner, receipt printer, and cash drawer.
4. Obtain required local tax, receipt, privacy, and retention sign-off.
5. Set the store business timezone before the first transaction. Do not change
   it during the pilot; sales, expenses, reports, and overdue dates use this
   timezone while persisted timestamps remain UTC.
6. Confirm store identity, currency, payment methods, receipt details, users,
   permissions, opening stock, suppliers, and customer balances.

## Daily Procedure

1. Confirm API/database health and no unresolved alert or previous open session.
2. Open the assigned register with a witnessed opening cash count.
3. Exercise normal cash/card/debt sales, modifiers, hold/resume, receipts, and
   inventory movements. Record any exceptional void, refund, expense, payout,
   debt payment, or stock adjustment with its business reason.
4. Before close, resolve held tickets and review receipt sequence, tender totals,
   refunds, voids, expenses, debts, negative stock, and integration incidents.
5. Count the drawer, close the session, and reconcile expected versus counted
   cash. A variance requires a written explanation and owner sign-off.
6. Export or capture the shift and daily reports, confirm the off-host backup and
   monitoring checks, then record the evidence privately without customer PII.

## Stop Conditions

Stop trading on the pilot tenant and escalate when any of these remains
unexplained: tenant data exposure, duplicate/missing receipt, incorrect total or
change, unreconciled cash, duplicated write after retry, corrupt inventory,
failed backup, unavailable API/database, or inability to reproduce a refund or
void audit trail. Fixing a severity-one financial, security, or tenant-isolation
defect restarts the seven-day evidence window.

## Evidence Record

Keep the following outside the repository in an access-controlled location:

| Day | Date | Register/shift | Opening/closing evidence | Variance | Exceptions resolved | Backup/monitor green | Owner sign-off |
|---|---|---|---|---|---|---|---|
| 1-7 |  |  |  |  |  |  |  |

General onboarding is approved only when all seven rows are complete, no stop
condition remains open, and the final owner review confirms money, stock,
receipts, and audit history agree.
