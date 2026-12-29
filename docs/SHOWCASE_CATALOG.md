# Palestinian sample catalog

**For isolated testing only.** Use disposable data only. Leave the published showcase and all existing inventory untouched. Never run this loader during an upgrade. The [local café fixture](LOCAL_DEVELOPMENT.md) is separate.

1. In an isolated test environment, choose a company explicitly marked **Practice only**. A trial or demo name never qualifies a legacy company. Do not reclassify it.
2. The first practice branch already has a preset. Choose **Branches → Add branch → Empty** and give the new branch a unique name. Leave it unpublished.
3. From `backend/`, supply both arguments to `php artisan app:seed-showcase-store "<company-code>" "<branch-name>"`. The name must match exactly one branch in that practice company. It must be empty and unpublished.
4. Verify **48 bottles** of mineral water (`PS-WAT-001`) and a single opening stock movement for 48. If the result is uncertain, inspect the catalog and stock history before taking further action.

Load once. The loader must refuse a repeat without changing prices, costs, archived products or quantities after sales. Never clear a branch to run it again. Use a new empty practice branch for another exercise. Production requires separate authorization and `--force`, which cannot override the target checks.

The sample includes مسخّن رول, سندويشة فلافل, كعك القدس بالحلوم, بيتزا خضار القدس, ليمون ونعنع, قهوة عربية and مياه معدنية. Prices and costs are examples. Product images live in `public/showcase/`. Prepared dishes use size and extras options without finished-goods stock.
