<?php

namespace App\Support;

use App\Models\Product;
use App\Models\Store;
use Carbon\CarbonImmutable;

/** Local, read-only answers. The caller establishes the branch, role and a consistent snapshot. */
final class ShopAnswers
{
    public function __construct(private readonly CustomerAccountService $accounts) {}

    public function read(Store $store, string $intent, string $period, string $locale): array
    {
        $zone = StoreTime::timezone($store);
        $now = CarbonImmutable::now($zone);
        $date = match ($period) {
            'today' => $now, 'yesterday' => $now->subDay(), default => null,
        };
        $ar = $locale === 'ar';
        $day = $date?->toDateString();
        $result = [
            'intent' => $intent, 'period' => $period, 'asOf' => $now->toISOString(), 'timezone' => $zone,
            'range' => $day ? ['from' => $day, 'to' => $day] : null, 'currency' => $store->currency,
            'storeId' => $store->id, 'branch' => $ar && $store->name_ar ? $store->name_ar : $store->name,
        ];
        $answer = match ($intent) {
            'sales_net', 'sales_summary', 'sales_gross', 'refunds_total' => $this->sales($store, $date, $intent, $ar),
            'drawer_expected' => $this->drawer($store, $ar),
            'low_stock' => $this->stock($store, $ar),
            'outstanding_count' => $this->debts($store, $ar),
            'profit_report' => ['outcome' => 'unsupported', 'destination' => 'reports', 'message' => $ar
                ? 'راجع تقرير الربح التقديري وتكاليف الأصناف.' : 'Check estimated profit and item costs in the report.'],
            'unsupported' => ['outcome' => 'unsupported', 'message' => $ar
                ? 'أعرض ملخّصات فقط. لا أعدّل السجلات ولا أشارك بيانات الزبائن.'
                : 'I can show summaries only. I can’t change records or share customer details.'],
            default => ['outcome' => 'clarify', 'message' => $ar
                ? 'اختر سؤالًا واحدًا لهذا الفرع. للمبيعات والمرتجعات حدّد اليوم أو أمس.'
                : 'Choose one question for this branch. For sales or refunds, specify today or yesterday.'],
        };

        return $result + $answer + ['value' => null, 'unit' => null, 'complete' => false, 'destination' => null];
    }

    private function sales(Store $store, CarbonImmutable $date, string $intent, bool $ar): array
    {
        $ledger = new PeriodLedger($store, StoreTime::rangeBoundsUtc($store, $date, $date));
        if (! $this->reconciled($ledger)) {
            return $this->unavailable($ar, 'reports');
        }
        $summary = SalesTotals::for($ledger->orders());
        $returns = Money::cents($summary['returns']);
        $refunded = $this->money($returns, $store);
        if ($intent === 'refunds_total') {
            return $this->answer($returns, 'minor', 'reports', $ar ? "إجمالي المرتجعات {$refunded}." : "Total refunds were {$refunded}.");
        }
        $net = Money::cents($summary['totalSales']);
        $total = $this->money($net, $store);
        if ($intent === 'sales_gross' || $intent === 'sales_summary') {
            $gross = Money::cents($summary['grossSales']);
            $before = $this->money($gross, $store);
            $heading = $ar ? "المبيعات قبل المرتجعات {$before}" : "Sales before returns {$before}";
            if ($intent === 'sales_gross') {
                return $this->answer($gross, 'minor', 'reports', $heading);
            }
            $lines = [$heading];
            if ($returns > 0) {
                $lines[] = $ar ? "المرتجعات {$refunded}" : "Returns {$refunded}";
            }
            $voids = Money::cents($summary['priorVoidAmount']);
            if ($voids > 0) {
                $voided = $this->money($voids, $store);
                $lines[] = $ar ? "إلغاء مبيعات سابقة {$voided}" : "Earlier sales voided {$voided}";
            }
            $lines[] = $ar ? "صافي المبيعات {$total}" : "Net sales {$total}";

            return $this->answer($net, 'minor', 'reports', implode("\n", $lines));
        }
        $message = $ar ? "صافي المبيعات {$total}" : "Net sales were {$total}";
        if ($returns > 0) {
            $message .= $ar ? " بعد إرجاع {$refunded}" : " after {$refunded} in refunds";
        }

        return $this->answer($net, 'minor', 'reports', $message.'.');
    }

    private function reconciled(PeriodLedger $ledger): bool
    {
        // Verify each document. An overstatement on one cannot hide a shortage on another.
        return ! $ledger->orders()->join('orders as bill', 'bill.id', '=', 'o.id')
            ->where(fn ($q) => $q->whereNull('bill.seller_snapshot->currency')
                ->orWhere('bill.seller_snapshot->currency', '!=', $ledger->store->currency)
                ->orWhereRaw('((bill.refund_of_order_id IS NULL AND bill.total < 0) OR (bill.refund_of_order_id IS NOT NULL AND bill.total > 0))')
                ->orWhereRaw('EXISTS (SELECT 1 FROM payments p WHERE p.order_id = bill.id
                    AND CASE WHEN bill.refund_of_order_id IS NULL THEN p.amount ELSE -p.amount END < 0)')
                ->orWhereRaw('EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = bill.id AND
                    ((bill.refund_of_order_id IS NULL AND (i.quantity <= 0 OR i.line_total < i.discount_share))
                    OR (bill.refund_of_order_id IS NOT NULL AND (i.quantity >= 0 OR i.line_total > 0))))')
                ->orWhereNotExists(fn ($items) => $items->selectRaw('1')->from('order_items as line')->whereColumn('line.order_id', 'bill.id'))
                ->orWhereRaw('ROUND(bill.total * 100) <> (SELECT SUM(ROUND(i.line_total * 100) - ROUND(i.discount_share * 100))
                    FROM order_items i WHERE i.order_id = bill.id)')
                ->orWhereRaw('ROUND(bill.total * 100) <> COALESCE((SELECT SUM(ROUND(p.amount * 100))
                    FROM payments p WHERE p.order_id = bill.id), 0)'))->exists();
    }

    private function drawer(Store $store, bool $ar): array
    {
        $sessions = $store->cashSessions()->where('status', 'open')->limit(2)->get();
        $session = $sessions->first();
        if (! $session || $sessions->count() !== 1 || $session->closing_snapshot !== null) {
            return ['outcome' => 'unavailable', 'destination' => 'drawer', 'message' => $ar
                ? 'لا توجد وردية مفتوحة مؤكدة لهذا الفرع.' : 'No confirmed open shift for this branch.'];
        }
        abort_if(DrawerSummary::blind($store, $session), 403);
        $snapshot = DrawerSummary::for($store, $session);
        $expected = Money::cents($snapshot['expectedCash']);
        if (! DrawerReconciliation::matches($store, $session, $snapshot)) {
            return $this->unavailable($ar, 'drawer');
        }
        $money = $this->money($expected, $store);

        return $this->answer($expected, 'minor', 'drawer', $ar ? "المتوقع بالدرج {$money}." : "Expected cash in the drawer is {$money}.");
    }

    private function stock(Store $store, bool $ar): array
    {
        $low = $store->products()->where('active', true)->where('sold_out', false)->lowStock();
        $count = $low->count();
        if (! $count) {
            return $this->answer(0, 'count', 'stock', $ar ? 'لا توجد أصناف متاحة للبيع تحت حدّ التنبيه أو عنده.' : 'No sellable items are at or below their stock threshold.');
        }
        $items = $low->orderBy('stock_qty')->orderBy('id')->limit(3)->get(['name', 'name_ar', 'stock_qty', 'unit']);
        $names = $items->map(function (Product $item) use ($ar) {
            $name = $ar && $item->name_ar ? $item->name_ar : $item->name;
            $quantity = $this->quantity($item, $ar);

            return $ar ? "{$name} بقي {$quantity}" : "{$name} has {$quantity} left";
        })->implode($ar ? '، ' : ', ');
        $message = $ar ? "عدد الأصناف القريبة من النفاد هو {$count}. {$names}."
            : ($count === 1 ? "Stock is low for one item. {$names}." : "Stock is low for {$count} sellable items. {$names}.");

        return $this->answer($count, 'count', 'stock', $message);
    }

    private function debts(Store $store, bool $ar): array
    {
        $count = (int) $this->accounts->totals($store)->debtors;
        $message = $ar ? "عدد الحسابات التي عليها دين هو {$count}. التفاصيل في كشف الذمم."
            : ($count === 1 ? '1 account has a balance due.' : "{$count} accounts have a balance due.");

        return $this->answer($count, 'count', 'accounts', $message);
    }

    private function money(int $cents, Store $store): string
    {
        $unit = $store->currency === 'ILS' ? '₪' : $store->currency;

        return "\u{2066}".number_format($cents / 100, 2, '.', ',')." {$unit}\u{2069}";
    }

    private function quantity(Product $product, bool $ar): string
    {
        $milli = (int) round($product->stock_qty * 1000);
        if (! in_array($product->unit, ['kg', 'liter'], true)) {
            return (string) ($milli / 1000);
        }
        $small = abs($milli) % 10 !== 0 || ($milli !== 0 && abs($milli) < 1000);
        $units = $product->unit === 'kg' ? ($ar ? ['كغم', 'غ'] : ['kg', 'g']) : ($ar ? ['لتر', 'مل'] : ['L', 'mL']);

        return $small ? $milli.' '.$units[1] : ($milli / 1000).' '.$units[0];
    }

    private function answer(int $value, string $unit, string $destination, string $message): array
    {
        return ['outcome' => 'answer', 'complete' => true, ...compact('value', 'unit', 'destination', 'message')];
    }

    private function unavailable(bool $ar, string $destination): array
    {
        return ['outcome' => 'unavailable', 'destination' => $destination, 'message' => $ar
            ? 'الأرقام غير متطابقة. راجع السجل قبل اعتماد المبلغ.' : 'The totals do not reconcile. Check the records before using this figure.'];
    }
}
