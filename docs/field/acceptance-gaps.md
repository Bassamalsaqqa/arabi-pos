# What remains before acceptance

**Supervised practice only.** Review of both January briefs at `49add706`. The [matrix](coverage.md) covers the [router](../../src/App.tsx) and the [index](surfaces.md) includes the application TSX files. A suite name records intended coverage. The [live observations](store-workflows.md) belong to `5976a169`. No live access or new test run in this review.

## Open software requirement

**An owner cannot trace the full cost of one SKU through history and export.** Repeat the [water journey](shop-day.md) and open Products → History after counting 13 against 14. The [test](../../backend/tests/Feature/ShopDayTest.php#L346) checks the ₪2 cost in storage. The [history API](../../backend/app/Http/Controllers/Api/ProductController.php#L378) supplies cost [only for transfers](../../backend/app/Support/TransferCosts.php#L47). The [dialog](../../src/features/products/components/StockDialogs.tsx#L155) shows the change and resulting balance but omits source IDs. [Report downloads](../../backend/routes/api.php#L230) cannot reproduce the movement trail. Verify all six movements across authorized branches against their documents, including the ₪2 shortage and final 17 pieces. Preserve unknown costs and historical values after repricing.

## Evidence still needed

| Condition | Evidence and remaining check |
|---|---|
| Complete shop day | [API balances](shop-day.md) and [paired scripts](actions.md) cover separate steps. Repeat an uninterrupted AR then EN shift with concurrent selling, restricted staff and owner across two branches and isolated companies. Include low-stock replenishment, correction, interrupted save, reconnect and close. Compare human waits, mistakes and help from identical starts. |
| Merchant and platform controls | For each remaining role, flag, dialog and output record actual empty, invalid, save, edit, cancel, denial and retry outcomes. Match prints and downloads to postings. Verify audit filters after each lifecycle change, account recovery, suspension, tenant switch and fixture cleanup. [Financial examples](financial.md) assume no tax. |
| Freshness and practice | [Admin](admin.md) and [merchant](merchant-refresh.md) timings use simulated delays. The [browser check](../../e2e/field-audit.spec.ts#L11) dispatches focus and checks 0 → 1. Time genuine session returns and failed reads. An open merchant tab can stay stale. [Legacy impact and Arabic replacements](legacy.md) need authorized evidence. Practice files retain rows and lose their warning if renamed. |
| Accessibility and devices | [27 palette pairs](contrast.md) and [selected captures](README.md) leave rendered states, target sizes, focus, screen readers and manual review across both engines, eight sizes, themes, input modes and 200% zoom and text scaling open. Record physical models, configuration and results on the [field sheet](../studio/field-trial.md), including printed label scan-back, Arabic receipts, drawer and scanner reconnect. |
| Release evidence | Attach clean setup, cleanup and rollback results, independent review and final revision CI links for both databases, concurrency, frontend, Node, builds and browser suites with skips and retries. The [five-second search stall](profile.md) still needs representative hardware. |

## Unsupported or separate decisions

- [Roles](../../backend/app/Support/RoleAbilities.php) have no dedicated stock clerk. [Approval](../../backend/app/Support/StockCountService.php#L75) requires a complete scope. Select shelf items explicitly. There is no shelf ledger or partial posting.
- [Prepared food and bakery](cafe-bakery.md) use entered costs and manual adjustments. No automatic ingredient consumption, production batches, lot or expiry tracking. Damage and waste reduce stock without expensing the loss. Bakery margin of ₪11.25 leaves ₪7.50 after those losses.
- No sample-reset preview, expiring invitation grant or proven offline posting. Use separate practice companies. Keep [operational gates](README.md#before-real-use) separate, including delivered alerts, off-site restore, credential and Figma confirmations, merchant setup, local approvals and seven reconciled pilot days.
