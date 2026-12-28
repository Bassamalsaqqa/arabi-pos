# Next session

Read the [release checklist](PRODUCTION_CHECKLIST.md) for the verified revision and open gates. Follow the [roadmap](ROADMAP.md) for owner decisions. Keep secrets, customer data and raw operational evidence outside Git.

## Verify a change

After [local setup](LOCAL_DEVELOPMENT.md), run from the repository root. The browser suite uses a private temporary SQLite database and ports 8001, 4173 and 4174. Use installed Chrome locally or Playwright Chromium in CI. Hosted workflows are manual.

```bash
npm run typecheck && npm run lint && npm test &&
  (cd backend && vendor/bin/pint --test && php artisan test) &&
  npm run test:e2e && npm run build && npm run build:menu
```

Run both [MySQL test groups](LOCAL_DEVELOPMENT.md) on a dedicated disposable database. Use a second writer to check balances, aging, purchase quantities and supplier bills while posting sales, returns, deliveries and payments. For layout changes, switch languages in the running app and check the [device matrix](UI_BILINGUAL_ACCEPTANCE.md).

Page through an older statement and reprint the original collection while a second till posts a payment. Compare debt and aging at midnight. Check gross, returns and net in the owner’s answer against the same daily report. Check that correcting an unreceived transfer restores debt without recording a payout. For competing cash voids, verify one payout, one stock restoration and one review of the interrupted request. Interrupt a card return, cancel its reservation from the second till after verifying zero payout, then confirm the original tab cannot pay out. Reopen an interrupted purchase delivery in the same browser. Retry its saved quantities before starting a second delivery. For stock counts, drop the second batch reply, reload and verify a newer observation survives retry and approval. Exercise a drawer with over 75 movements, then verify all entries in the closed report. Check that mixed units have no combined quantity in the CSV.

## Protect transactions across upgrades

- If a response is lost after money changes hands, inspect the original ticket, receipt and terminal first. Retry the unchanged operation with its original key. With no PIN supervisor after cutoff, have the owner check the cashier’s reference under Drawer on another signed-in device. Match cash, card, store credit, debt, discounts and change. After renewal, reload the original cashier’s tab. Check for the original receipt before recording an approved payment or opening a new drawer. Release a held ticket only after confirming it is unpaid. Never take payment twice or clear browser storage to dismiss a pending sale.
- Confirm that a second device cannot close a drawer during a live payment review. Finish reviews before maintenance and check open drawers and pending transactions. Verify each branch’s timezone and currency before trading. Posted records fix the reporting timezone. Dispatch fixes both branches’ currency. Compare source costs after receipt and physical return, including missing and zero costs. Compare receipt totals, balances and stock before and after migration. Check that account unlock keeps subscription pauses in place. Compare trial deadlines, manual access and historical rates. Try invoicing the exact paid month and the unpaid gap after a late extension. Check that a retired plan keeps its access cutoff without delaying a manual renewal, and a billing pause still allows payment of existing invoices. Change an assignment during plan retirement and check the new review. For verified bank corrections, race the same reference and compare both months using the original payment date.
- After an interrupted branch creation, the same administrator should reopen Branches in the same browser and retry the saved request before creating another.
- For an authorized release, run `npm run build:hostinger-shared` from a clean commit. Match the package’s backend `REVISION` to that commit. Follow the [hosting runbook](HOSTINGER_DEPLOYMENT.md). If a migration stops midway, suspend writes and follow [recovery](DISASTER_RECOVERY.md). Never assume a code rollback reverses schema changes.
- After the update, run `npm run check:production-health` and record results against the exact revision. A successful HTTP check cannot certify a browser session. If the CDN blocks automated menu visits, verify the menu on a physical device and record the limitation. Refresh this handoff after each pass.
