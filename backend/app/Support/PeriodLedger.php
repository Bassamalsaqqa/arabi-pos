<?php

namespace App\Support;

use App\Models\Store;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/** Posting dates keep a later reversal from rewriting the original business day. */
final readonly class PeriodLedger
{
    public function __construct(public Store $store, public array $bounds) {}

    public function orders(): Builder
    {
        // A sale and void inside a single period cancel. If they straddle a
        // boundary, retain the sale and post its signed reversal on the void day.
        $fields = ['id', 'store_id', 'receipt_number', 'cashier_id', 'cashier_name', 'refund_of_order_id', 'discount_reason_code'];
        $positive = DB::table('orders')->where('store_id', $this->store->id)->whereBetween('created_at', $this->bounds)
            ->where(fn ($q) => $q->whereIn('status', ['completed', 'partially_refunded', 'refunded'])
                ->orWhere(fn ($q) => $q->where('status', 'voided')->where('voided_at', '>', $this->bounds[1])))
            ->select($fields)->selectRaw('created_at, total, subtotal, discount, 1 AS entry_sign');
        $reversed = $this->voids()->where('created_at', '<', $this->bounds[0])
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
            ->where(fn ($q) => $q->whereIn('source', ['collection', 'collection_reversal'])
                ->orWhere(fn ($old) => $old->whereNull('source')->whereNull('order_id')->where('type', 'payment')));
    }

    public function supplierPayments(): Builder
    {
        return DB::table('supplier_bill_payments as p')->join('supplier_bills as b', 'b.id', '=', 'p.supplier_bill_id')
            ->where('b.store_id', $this->store->id)->whereBetween('p.paid_at', $this->bounds);
    }

    public function expenses(bool $reversed = false): Builder
    {
        return DB::table('expenses')->where('store_id', $this->store->id)
            ->whereBetween($reversed ? 'deleted_at' : 'created_at', $this->bounds);
    }

    public function amounts(): array
    {
        $collections = $this->collections()->groupBy('method')
            ->selectRaw("method, SUM(CASE WHEN source = 'collection_reversal' THEN -amount ELSE amount END) AS amount")
            ->pluck('amount', 'method')->map(fn ($value) => Money::cents($value));
        $expenses = Money::cents($this->expenses()->sum('amount')) - Money::cents($this->expenses(true)->sum('amount'));
        $voids = $this->voids()->selectRaw('COUNT(*) AS documents, SUM(total) AS amount')->first();

        return [
            'expenseAmount' => Money::decimal($expenses),
            'collections' => Money::decimal($collections->sum()),
            'unclassifiedCollected' => Money::decimal($collections->get('', 0)),
            'cashCollected' => Money::decimal($collections->get('cash', 0)),
            'cardCollected' => Money::decimal($collections->get('card', 0)),
            'transferCollected' => Money::decimal($collections->get('transfer', 0)),
            'supplierPayments' => Money::decimal(Money::cents($this->supplierPayments()->sum('p.amount'))),
            'voidAmount' => Money::decimal(Money::cents($voids->amount ?? 0)), 'voidCount' => (int) $voids->documents,
        ];
    }
}
