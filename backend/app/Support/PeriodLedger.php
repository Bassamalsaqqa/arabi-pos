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
        return SalesTotals::posted($this->store)->whereBetween('o.created_at', $this->bounds);
    }

    public function voids(): Builder
    {
        return DB::table('orders')->where('store_id', $this->store->id)
            ->where('status', 'voided')->whereBetween('created_at', $this->bounds);
    }

    public function collections(): Builder
    {
        return DB::table('customer_debt_movements')->where('store_id', $this->store->id)
            ->whereIn('source', ['collection', 'collection_reversal'])->whereBetween('created_at', $this->bounds);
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
            ->selectRaw("method, SUM(CASE WHEN source = 'collection' THEN amount ELSE -amount END) AS amount")
            ->pluck('amount', 'method')->map(fn ($value) => Money::cents($value));
        $expenses = Money::cents($this->expenses()->sum('amount')) - Money::cents($this->expenses(true)->sum('amount'));
        $voids = $this->voids()->selectRaw('COUNT(*) AS documents, SUM(total) AS amount')->first();

        return [
            'expenseAmount' => Money::decimal($expenses),
            'collections' => Money::decimal($collections->sum()),
            'cashCollected' => Money::decimal($collections->get('cash', 0)),
            'cardCollected' => Money::decimal($collections->get('card', 0)),
            'transferCollected' => Money::decimal($collections->get('transfer', 0)),
            'supplierPayments' => Money::decimal(Money::cents($this->supplierPayments()->sum('p.amount'))),
            'voidAmount' => Money::decimal(Money::cents($voids->amount ?? 0)), 'voidCount' => (int) $voids->documents,
        ];
    }
}
