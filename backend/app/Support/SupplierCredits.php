<?php

namespace App\Support;

use App\Models\Store;
use App\Models\SupplierBill;
use App\Models\SupplierCredit;
use App\Models\SupplierReturn;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class SupplierCredits
{
    /** Only credit attached to a supplier bill may be applied. The store and bill are locked by the caller. */
    public static function issue(Store $store, SupplierReturn $return, SupplierBill $bill, int $cents, User $actor): SupplierCredit
    {
        $issued = Money::cents(SupplierCredit::where('store_id', $store->id)->where('source_bill_id', $bill->id)->sum('amount'));
        if ($issued + $cents > Money::cents($bill->total_amount)) {
            throw ValidationException::withMessages(['items' => ['Check the original bill and prior credits before posting this return.']]);
        }
        $credit = SupplierCredit::create([
            'store_id' => $store->id, 'supplier_id' => $bill->supplier_id, 'supplier_return_id' => $return->id,
            'source_bill_id' => $bill->id, 'currency' => $store->currency, 'amount' => Money::decimal($cents),
        ]);
        $amount = min($cents, Money::cents($bill->remaining_amount));
        if ($amount > 0) {
            self::apply($store, $credit, $bill, $amount, $actor);
        }

        return $credit;
    }

    public static function apply(Store $store, SupplierCredit $credit, SupplierBill $bill, int $amount, User $actor): void
    {
        PurchaseBills::checkHistory($bill);
        $available = Money::cents($credit->amount) - Money::cents($credit->applications()->sum('amount'));
        $due = Money::cents($bill->remaining_amount);
        if ($bill->store_id !== $store->id || $credit->store_id !== $store->id || $credit->supplier_id !== $bill->supplier_id ||
            $credit->currency !== $store->currency || $amount <= 0 || $amount > min($available, $due)) {
            throw ValidationException::withMessages(['creditId' => ['Apply available credit to an outstanding bill of the same supplier.']]);
        }
        $credited = Money::cents($bill->credited_amount);
        if ($due + $credited + Money::cents($bill->paid_amount) !== Money::cents($bill->total_amount)) {
            throw ValidationException::withMessages(['creditId' => ['Reconcile the balance on this bill first.']]);
        }
        $credit->applications()->create([
            'supplier_bill_id' => $bill->id, 'created_by_user_id' => $actor->id, 'amount' => Money::decimal($amount),
        ]);
        $bill->update([
            'credited_amount' => Money::decimal($credited + $amount), 'remaining_amount' => Money::decimal($due - $amount),
            'status' => $due === $amount ? 'paid' : 'partial',
        ]);
    }

    public static function available(Store $store): Builder
    {
        $used = DB::table('supplier_credit_applications as a')->join('supplier_credits as sc', 'sc.id', '=', 'a.supplier_credit_id')
            ->where('sc.store_id', $store->id)->groupBy('a.supplier_credit_id')->selectRaw('a.supplier_credit_id, sum(a.amount) as used_amount');

        return SupplierCredit::leftJoinSub($used, 'applied', 'applied.supplier_credit_id', '=', 'supplier_credits.id')
            ->where('store_id', $store->id)->where('currency', $store->currency)
            ->whereRaw('round(amount - coalesce(used_amount, 0), 2) > 0')
            ->selectRaw('supplier_credits.*, round(amount - coalesce(used_amount, 0), 2) as available');
    }

    public static function totalQuery(Store $store): \Illuminate\Database\Query\Builder
    {
        return DB::query()->fromSub(self::available($store), 'credits')->selectRaw('coalesce(sum(available), 0)');
    }
}
