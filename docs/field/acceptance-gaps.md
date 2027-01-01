# What remains before acceptance

**Supervised practice only.** Review of both January briefs at `49add706`. The [matrix](coverage.md) covers the [router](../../src/App.tsx) and the [index](surfaces.md) includes the application TSX files. A suite name records intended coverage. The [live observations](store-workflows.md) belong to `5976a169`. The original review used no live access. The history follow-up below uses local synthetic data.

## SKU history and export · draft implementation

In Products → History, select **Show more** until the branch history is complete, then **Download CSV**. Repeat in the other authorized branch. Earlier downloads are marked `-partial` and `loaded-only`. Practice files carry `practice-only-` in the name and a marker on each row. The [owner export](../../src/features/products/utils/movementCsv.ts) includes movement and source IDs, signed quantities, balances and recorded unit cost or exact amount and quantity. Unknown costs stay blank with status `unknown`. A verified zero stays 0.00.

[ShopDayTest](../../backend/tests/Feature/ShopDayTest.php) checks the [water journey](shop-day.md) across five movements in A and one in B. Repricing to ₪9 leaves the one-piece shortage at ₪2. The shelves finish at 13 and 4 pieces. Managers retain existing transfer costs only in history. Cashiers cannot open history. [Arabic and English component tests](../../src/test/movement-history.test.tsx) cover pagination and CSV content. Synthetic AR/EN browser tests checked downloads on both sides of a transfer, including unknown, zero and ₪1.25 costs. Repeat on field devices before rollout.

## Evidence still needed

| Condition | Evidence and remaining check |
|---|---|
| Complete shop day | [API balances](shop-day.md) and [paired scripts](actions.md) cover separate steps. Repeat an uninterrupted AR then EN shift with concurrent selling, restricted staff and owner across two branches and isolated companies. Include low-stock replenishment, correction, interrupted save, reconnect and close. Compare human waits, mistakes and help from identical starts. |
| Merchant and platform controls | For each remaining role, flag, dialog and output record actual empty, invalid, save, edit, cancel, denial and retry outcomes. Match prints and downloads to postings. Verify audit filters after each lifecycle change, account recovery, suspension, tenant switch and fixture cleanup. [Financial examples](financial.md) assume no tax. |
| Freshness and practice | [Admin](admin.md) and [merchant](merchant-refresh.md) timings use simulated delays. The [browser check](../../e2e/field-audit.spec.ts#L11) dispatches focus and checks 0 → 1. Time genuine session returns and failed reads. An open merchant tab can stay stale. [Legacy impact and Arabic replacements](legacy.md) need authorized evidence. Check which other practice files lose their warning if renamed. |
| Accessibility and devices | [27 palette pairs](contrast.md) and [selected captures](README.md) leave rendered states, target sizes, focus, screen readers and manual review across both engines, eight sizes, themes, input modes and 200% zoom and text scaling open. Record physical models, configuration and results on the [field sheet](../studio/field-trial.md), including printed label scan-back, Arabic receipts, drawer and scanner reconnect. |
| Release evidence | Attach clean setup, cleanup and rollback results, independent review and final revision CI links for both databases, concurrency, frontend, Node, builds and browser suites with skips and retries. The [five-second search stall](profile.md) still needs representative hardware. |

## Unsupported or separate decisions

- [Roles](../../backend/app/Support/RoleAbilities.php) have no dedicated stock clerk. [Approval](../../backend/app/Support/StockCountService.php#L75) requires a complete scope. Select shelf items explicitly. There is no shelf ledger or partial posting.
- [Prepared food and bakery](cafe-bakery.md) use entered costs and manual adjustments. No automatic ingredient consumption, production batches, lot or expiry tracking. Damage and waste reduce the after-loss estimate without posting a cash expense. Bakery margin of ₪11.25 leaves ₪7.50 after those losses.
- No sample-reset preview, expiring invitation grant or proven offline posting. Use separate practice companies. Keep [operational gates](README.md#before-real-use) separate, including delivered alerts, off-site restore, credential and Figma confirmations, merchant setup, local approvals and seven reconciled pilot days.
