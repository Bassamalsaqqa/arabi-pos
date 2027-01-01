<?php

namespace App\Support;

use App\Models\Store;
use Brick\Math\BigRational;
use Brick\Math\Exception\IntegerOverflowException;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Pagination\Cursor;
use Illuminate\Support\Facades\DB;

/** Posting dates keep a later reversal from rewriting the original business day. */
final readonly class PeriodLedger
{
    private bool $omitPriorVoids;

    public function __construct(public Store $store, public array $bounds) {}

    // Only reuse the absence of reversals inside this report's repeatable-read
    // transaction. Without the UNION, the database can flatten the order join.
    public static function forReport(Store $store, CarbonImmutable $from, CarbonImmutable $to): self
    {
        $snapshot = new self($store, StoreTime::rangeBoundsUtc($store, $from, $to));
        $snapshot->omitPriorVoids = DB::transactionLevel() > 0 && ! $snapshot->priorVoids()->exists();

        return $snapshot;
    }

    private function priorVoids(): Builder
    {
        return $this->voids()->where('created_at', '<', $this->bounds[0]);
    }

    public function orders(): Builder
    {
        // A sale and void inside a single period cancel. If they straddle a
        // boundary, retain the sale and post its signed reversal on the void day.
        $fields = ['id', 'store_id', 'receipt_number', 'cashier_id', 'cashier_name', 'refund_of_order_id', 'discount_reason_code'];
        $positive = DB::table('orders')->where('store_id', $this->store->id)->whereBetween('created_at', $this->bounds)
            ->where(fn ($q) => $q->whereIn('status', ['completed', 'partially_refunded', 'refunded'])
                ->orWhere(fn ($q) => $q->where('status', 'voided')->where('voided_at', '>', $this->bounds[1])))
            ->select($fields)->selectRaw('created_at, total, subtotal, discount, 1 AS entry_sign');
        if ($this->omitPriorVoids ?? false) {
            return DB::query()->fromSub($positive, 'o');
        }
        $reversed = $this->priorVoids()
            ->select($fields)->selectRaw('voided_at AS created_at, -total AS total, 0 AS subtotal, 0 AS discount, -1 AS entry_sign');

        return DB::query()->fromSub($positive->unionAll($reversed), 'o');
    }

    public function voids(): Builder
    {
        return DB::table('orders')->where('store_id', $this->store->id)
            ->where('status', 'voided')->whereBetween('voided_at', $this->bounds);
    }

    public function collections(): Builder
    {
        return DB::table('customer_debt_movements')->where('store_id', $this->store->id)
            ->whereBetween('created_at', $this->bounds)
            ->where(fn ($q) => $q->whereIn('source', ['collection', 'collection_reversal', 'collection_correction'])
                ->orWhere(fn ($old) => $old->whereNull('source')->whereNull('order_id')->where('type', 'payment')));
    }

    public function supplierPayments(): Builder
    {
        return DB::table('supplier_bill_payments as p')->join('supplier_bills as b', 'b.id', '=', 'p.supplier_bill_id')
            ->where('b.store_id', $this->store->id)->whereBetween('p.paid_at', $this->bounds);
    }

    /** @return array{cents: ?int, active: bool} */
    public function inventoryLosses(): array
    {
        // Expiry is recorded as waste. Only shelf corrections and approved counts
        // affect profit. Opening balances, imports and trade already have their own basis.
        $groups = DB::table('stock_movements')->where('store_id', $this->store->id)
            ->whereBetween('created_at', $this->bounds)->where('delta', '<>', 0)
            ->where(fn ($q) => $q->whereIn('reason', ['damage', 'waste', 'expiry'])
                ->orWhere(fn ($q) => $q->where('reason', 'correction')->whereIn('reference_type', ['manual', 'stock_count'])))
            ->selectRaw('unit_cost_snapshot, cost_basis_cents, cost_basis_units, SUM(-ROUND(delta * 1000)) AS units')
            ->groupBy('unit_cost_snapshot', 'cost_basis_cents', 'cost_basis_units')->get();

        $parts = [];
        foreach ($groups->concat(TransferCosts::losses($this->store, $this->bounds)) as $row) {
            if ($row->unit_cost_snapshot === null || $row->unit_cost_snapshot < 0 ||
                ($row->cost_basis_units === null) !== ($row->cost_basis_cents === null) ||
                ($row->cost_basis_units !== null && ($row->cost_basis_units <= 0 || $row->cost_basis_cents < 0))) {
                return ['cents' => null, 'active' => true];
            }
            $parts[] = BigRational::ofFraction($row->cost_basis_cents ?? Money::cents($row->unit_cost_snapshot),
                $row->cost_basis_units ?? 1000)->multipliedBy((int) $row->units);
        }

        // A valid quantity times a valid unit cost can still exceed integer cents.
        try {
            return ['cents' => DiscountedCosts::roundedCents(BigRational::zero(), $parts), 'active' => $parts !== []];
        } catch (IntegerOverflowException) {
            return ['cents' => null, 'active' => true];
        }
    }

    public function expenses(bool $reversed = false): Builder
    {
        return DB::table('expenses')->where('store_id', $this->store->id)
            ->whereBetween($reversed ? 'deleted_at' : 'created_at', $this->bounds);
    }

    /** Signed as a contribution to the selected figure, just like amounts(). */
    public function entries(string $type, ?Cursor $cursor): array
    {
        $source = match ($type) {
            'expense' => $this->expenses()->selectRaw("id as entry_id, id as document_id, category as label, reference,
                created_at as posted_at, payment_method as method, amount, 'expense' as kind")
                ->unionAll($this->expenses(true)->selectRaw("id, id, category, reference, deleted_at, payment_method, -amount, 'expense_reversal'")),
            'supplier' => $this->supplierPayments()->selectRaw("p.id as entry_id, b.id as document_id, b.supplier_name as label,
                b.invoice_number as reference, p.paid_at as posted_at, p.method, p.amount,
                CASE WHEN p.reversal_of_id IS NULL THEN 'supplier' ELSE 'supplier_reversal' END as kind"),
            'collection', 'cash_collection' => $this->collections()
                ->when($type === 'cash_collection', fn ($query) => $query->where('method', 'cash'))
                ->select('receipt_snapshot->customerName as label')
                ->selectRaw("id as entry_id, customer_id as document_id, reference_number as reference, created_at as posted_at, method,
                    CASE WHEN source IN ('collection_reversal', 'collection_correction') THEN -amount ELSE amount END as amount,
                    COALESCE(source, 'collection') as kind"),
        };
        $page = DB::query()->fromSub($source, 'entries')->orderByDesc('posted_at')->orderByDesc('entry_id')->orderBy('kind')
            ->cursorPaginate(40, ['*'], 'cursor', $cursor);

        return [
            'rows' => $page->getCollection()->map(fn ($entry) => [
                'id' => $entry->kind.'-'.$entry->entry_id, 'documentId' => $entry->document_id,
                'label' => $entry->label, 'reference' => $entry->reference, 'method' => $entry->method,
                'postedAt' => CarbonImmutable::parse($entry->posted_at, 'UTC')->toISOString(),
                'amount' => Money::decimal(Money::cents($entry->amount)),
                'reversed' => str_ends_with($entry->kind, '_reversal') || $entry->kind === 'collection_correction',
                'correction' => $entry->kind === 'collection_correction',
            ]),
            'nextCursor' => $page->nextCursor()?->encode(),
        ];
    }

    public function amounts(): array
    {
        $collections = $this->collections()->groupBy('method')
            ->selectRaw("method, COUNT(*) AS documents, SUM(CASE WHEN source IN ('collection_reversal', 'collection_correction') THEN -amount ELSE amount END) AS amount")->get();
        $collected = $collections->pluck('amount', 'method')->map(fn ($value) => Money::cents($value));
        $expenseTotals = fn (bool $reversal) => $this->expenses($reversal)->selectRaw('COUNT(*) AS documents, SUM(amount) AS amount')->first();
        $expenses = $expenseTotals(false);
        $reversals = $expenseTotals(true);
        $suppliers = $this->supplierPayments()->selectRaw('COUNT(*) AS documents, SUM(p.amount) AS amount')->first();
        $voids = $this->voids()->selectRaw('COUNT(*) AS documents, SUM(total) AS amount')->first();

        return [
            'expenseCount' => (int) $expenses->documents + (int) $reversals->documents,
            'expenseAmount' => Money::decimal(Money::cents($expenses->amount ?? 0) - Money::cents($reversals->amount ?? 0)),
            'collectionCount' => (int) $collections->sum('documents'),
            'collections' => Money::decimal($collected->sum()),
            'unclassifiedCollected' => Money::decimal($collected->get('', 0)),
            'cashCollected' => Money::decimal($collected->get('cash', 0)),
            'cardCollected' => Money::decimal($collected->get('card', 0)),
            'transferCollected' => Money::decimal($collected->get('transfer', 0)),
            'supplierPaymentCount' => (int) $suppliers->documents,
            'supplierPayments' => Money::decimal(Money::cents($suppliers->amount ?? 0)),
            'voidAmount' => Money::decimal(Money::cents($voids->amount ?? 0)), 'voidCount' => (int) $voids->documents,
        ];
    }
}
