<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        DB::transaction(function (): void {
            $this->checkReversals(DB::table('payments as d')->join('orders as o', 'o.id', '=', 'd.order_id')
                ->where('d.method', 'cash')->where('o.status', 'voided'), 'payment', 'payment_void', 'o');
            $this->checkReversals(DB::table('expenses as d')->where('d.payment_method', 'cash')
                ->whereNotNull('d.deleted_at'), 'expense', 'expense_reversal', 'd');
            $this->backfill();
        });
    }

    private function checkReversals(Builder $documents, string $source, string $reverse, string $owner): void
    {
        // A fully absent pair nets to zero. Never silently accept one side,
        // a different drawer, or an amount that does not cancel the other leg.
        $mismatch = $documents
            ->join('cash_drawer_events as e', 'e.source_id', '=', 'd.id')
            ->whereIn('e.source_type', [$source, $reverse])
            ->leftJoin('cash_drawer_events as pair', fn ($join) => $join->on('pair.source_id', '=', 'd.id')
                ->on('pair.cash_session_id', '=', 'e.cash_session_id')->on('pair.store_id', '=', 'e.store_id')
                ->on('pair.source_type', '!=', 'e.source_type')->whereIn('pair.source_type', [$source, $reverse]))
            ->where(fn ($q) => $q->whereNull('pair.id')->orWhereNull($owner.'.cash_session_id')
                ->orWhereColumn('e.store_id', '!=', $owner.'.store_id')->orWhereColumn('e.cash_session_id', '!=', $owner.'.cash_session_id')
                ->orWhereRaw('e.amount + pair.amount <> 0 OR ABS(e.amount) <> d.amount'))
            ->exists();
        if ($mismatch) {
            throw new RuntimeException("Resolve the unmatched {$source} reversal before importing drawer history.");
        }
    }

    private function backfill(): void
    {
        // Older stores predate the ledger. Read only signed, attributable cash
        // documents. Historical debt payments have no known tender or shift.
        $this->append('cash_session', DB::table('cash_sessions as d')
            ->selectRaw("d.id, d.store_id, d.id AS session_id, d.opened_at AS posted, d.opened_by_user_id AS actor, 'opening_float' AS kind, d.opening_float AS amount"));
        $this->append('payment', DB::table('payments as d')
            ->join('orders as o', 'o.id', '=', 'd.order_id')
            ->join('cash_sessions as s', 's.id', '=', 'o.cash_session_id')->whereColumn('s.store_id', 'o.store_id')
            ->whereIn('o.status', ['completed', 'partially_refunded', 'refunded'])->where('d.method', 'cash')
            ->selectRaw("d.id, s.store_id, s.id AS session_id, o.created_at AS posted, o.cashier_id AS actor, CASE WHEN o.refund_of_order_id IS NULL THEN 'sale' ELSE 'refund' END AS kind, d.amount"));
        $this->append('expense', DB::table('expenses as d')
            ->join('cash_sessions as s', 's.id', '=', 'd.cash_session_id')->whereColumn('s.store_id', 'd.store_id')
            ->whereNull('d.deleted_at')->where('d.payment_method', 'cash')
            ->selectRaw("d.id, s.store_id, s.id AS session_id, d.created_at AS posted, d.created_by_user_id AS actor, 'expense' AS kind, -d.amount AS amount"));
        $this->append('supplier_bill_payment', DB::table('supplier_bill_payments as d')
            ->join('supplier_bills as b', 'b.id', '=', 'd.supplier_bill_id')
            ->join('cash_sessions as s', 's.id', '=', 'd.cash_session_id')->whereColumn('s.store_id', 'b.store_id')
            ->where('d.method', 'cash')
            ->selectRaw("d.id, s.store_id, s.id AS session_id, d.paid_at AS posted, d.created_by_user_id AS actor, 'supplier_payment' AS kind, -d.amount AS amount"));
    }

    private function append(string $source, Builder $query): void
    {
        $shift = $source === 'cash_session' ? 'd.id' : 's.id';
        $query->whereNotExists(fn ($q) => $q->selectRaw('1')->from('cash_drawer_events as e')
            ->whereColumn('e.cash_session_id', $shift)->where('e.source_type', $source)->whereColumn('e.source_id', 'd.id'))
            ->chunkById(80, function ($rows) use ($source): void {
                if ($rows->contains(fn ($row) => ! $row->posted)) {
                    throw new RuntimeException("A {$source} document is missing its posting date. Check drawer history before upgrading.");
                }
                DB::table('cash_drawer_events')->insert($rows->map(fn ($row) => [
                    'id' => (string) Str::ulid(), 'store_id' => $row->store_id,
                    'cash_session_id' => $row->session_id, 'source_type' => $source, 'source_id' => $row->id,
                    'type' => $row->kind, 'amount' => $row->amount, 'created_by_user_id' => $row->actor,
                    'created_at' => $row->posted, 'reason_code' => 'legacy_document',
                ])->all());
            }, 'd.id', 'id');
    }

    public function down(): void
    {
        // Preserve posted history. Previous readers recognize the same source keys.
    }
};
