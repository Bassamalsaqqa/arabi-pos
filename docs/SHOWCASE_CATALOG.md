# Palestinian sample catalog

For an existing **demo** branch, run `php artisan app:seed-showcase-store test main` in `backend/` after migrations. Replace `test main` with the exact company code and store name. This separate command is unnecessary for the [local café fixture](LOCAL_DEVELOPMENT.md).

It updates matching categories and modifier groups by English name and products by SKU, including archived matches. Check the target before any rerun. Production requires `--force` and separate authorization. Never run it during an upgrade.

The sample includes مسخّن رول, سندويشة فلافل, كعك القدس بالحلوم, بيتزا خضار القدس, ليمون ونعنع, قهوة عربية and tracked مياه معدنية. Prices and costs are examples. Product images live in `public/showcase/`. Prepared dishes use size and extras options without finished-goods stock.
