<?php

namespace App\Support;

use App\Models\Order;
use App\Models\Store;
use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\Response;

final class ReceiptSearch
{
    public static function query(Store $store, Request $request): Builder
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $data = $request->validate([
            'search' => ['nullable', 'string', 'max:180'], 'limit' => ['sometimes', 'integer', 'between:1,250'],
            'id' => ['sometimes', 'string', 'max:40'], 'customerId' => ['sometimes', 'string', 'max:40'],
            'cashierId' => ['sometimes', 'string', 'max:40'], 'sessionId' => ['sometimes', 'string', 'max:40'],
            'productId' => ['sometimes', 'string', 'max:40', 'prohibits:method,categoryId'],
            'categoryId' => ['sometimes', 'string', 'max:40', 'prohibits:method'],
            'method' => ['sometimes', Rule::in(['cash', 'card', 'debt', 'store_credit'])],
            'kind' => ['sometimes', Rule::in(['posted', 'sale', 'return', 'discount'])],
            'status' => ['sometimes', Rule::in(['completed', 'partially_refunded', 'refunded', 'voided'])],
            'exchangeFor' => ['sometimes', 'string', 'max:40'],
            'from' => ['required_with:to', 'string'], 'to' => ['required_with:from', 'string'],
        ]);
        $query = $store->orders()->getQuery()->select('orders.*');
        $bounds = null;
        if (isset($data['from'])) {
            $from = StoreTime::date($store, $data['from'], 'from');
            $to = StoreTime::date($store, $data['to'], 'to');
            if ($from->greaterThan($to)) {
                throw ValidationException::withMessages(['from' => ['Start must be on or before end.']]);
            }
            $bounds = StoreTime::rangeBoundsUtc($store, $from, $to);
        } elseif ($request->boolean('today')) {
            $bounds = StoreTime::todayBoundsUtc($store);
        }
        foreach (['id' => 'id', 'status' => 'status', 'customerId' => 'customer_id', 'cashierId' => 'cashier_id', 'sessionId' => 'cash_session_id'] as $input => $column) {
            if (isset($data[$input])) {
                $query->where($column, $data[$input]);
            }
        }
        $kind = $data['kind'] ?? null;
        if ($bounds && $kind) {
            $postings = (new PeriodLedger($store, $bounds))->orders()->selectRaw('o.id AS posting_id, o.entry_sign, o.created_at AS posted_at');
            $query->joinSub($postings, 'period', 'period.posting_id', '=', 'orders.id')->addSelect('period.entry_sign', 'period.posted_at', 'period.entry_sign as match_sign');
            if ($kind !== 'posted') {
                $query->where('period.entry_sign', 1);
            }
        } else {
            if ($bounds) {
                $query->whereBetween(($data['status'] ?? null) === 'voided' ? 'voided_at' : 'created_at', $bounds);
            }
            if ($kind) {
                $query->whereIn('status', ['completed', 'partially_refunded', 'refunded']);
            }
            $sign = "CASE WHEN status = 'voided' THEN 0 ELSE 1 END";
            $voids = ($data['status'] ?? null) === 'voided';
            $query->selectRaw("$sign AS entry_sign")->selectRaw($voids ? '1 AS match_sign, voided_at AS posted_at' : "$sign AS match_sign, created_at AS posted_at");
        }
        if ($kind) {
            if ($kind === 'return') {
                $query->whereNotNull('refund_of_order_id');
            } elseif ($kind !== 'posted') {
                $query->whereNull('refund_of_order_id');
                if ($kind === 'discount') {
                    $query->where('discount', '>', 0);
                }
            }
        }
        if (isset($data['exchangeFor'])) {
            $sale = $store->orders()->whereKey($data['exchangeFor'])->firstOrFail();
            $query->whereKeyNot($sale->id)->whereNull('refund_of_order_id')->where('status', 'completed')
                ->whereNotIn('id', $store->orders()->select('exchange_order_id')->whereNotNull('exchange_order_id')->toBase());
            if ($sale->customer_id) {
                $query->where(fn ($q) => $q->whereNull('customer_id')->orWhere('customer_id', $sale->customer_id));
            }
        }

        $customer = DB::table('customers')->where('customers.store_id', $store->id)->whereColumn('customers.id', 'orders.customer_id');
        if (($needle = trim($data['search'] ?? '')) !== '') {
            $match = '%'.strtr($needle, ['!' => '!!', '%' => '!%', '_' => '!_']).'%';
            $query->where(fn ($q) => $q->whereRaw("receipt_number LIKE ? ESCAPE '!'", [$match])
                ->orWhereExists((clone $customer)->selectRaw('1')->whereRaw("(name LIKE ? ESCAPE '!' OR phone LIKE ? ESCAPE '!')", [$match, $match]))
                ->orWhereHas('items', fn ($items) => $items->whereRaw("(name LIKE ? ESCAPE '!' OR name_ar LIKE ? ESCAPE '!')", [$match, $match])));
        }
        $query->selectSub($customer->select('name'), 'customer_name');

        // A split receipt can be worth ₪100 while the selected cash part was ₪40.
        if (isset($data['method'])) {
            $match = DB::table('payments')->whereColumn('payments.order_id', 'orders.id')->where('method', $data['method']);
            $query->whereExists((clone $match)->selectRaw('1'))->selectSub($match->selectRaw('SUM(amount)'), 'matched_amount');
        } elseif (isset($data['productId']) || isset($data['categoryId'])) {
            $match = DB::table('order_items')->whereColumn('order_items.order_id', 'orders.id')
                ->where(isset($data['productId']) ? 'product_id' : 'category_id_snapshot', $data['productId'] ?? $data['categoryId']);
            $query->whereExists((clone $match)->selectRaw('1'))->selectSub($match->selectRaw('SUM(line_total - discount_share)'), 'matched_amount');
        } else {
            $query->selectRaw(($kind === 'discount' ? 'discount' : 'total').' AS matched_amount');
        }

        return $query;
    }

    public static function page(Builder $query, Request $request): array
    {
        $cursor = PageCursor::read($request, 'created_at', 'id');
        $withControl = ! $cursor && $request->user()->tokenCan('reports.read');
        // Pagination adds a limit. Keep the full query available for multi-page controls.
        $pageQuery = $withControl ? clone $query : $query;
        $page = $pageQuery->with('payments:id,order_id,method,amount')->orderByDesc('created_at')->orderByDesc('id')
            ->cursorPaginate((int) $request->query('limit', 40), ['*'], 'cursor', $cursor);
        $control = null;
        if ($withControl) {
            $control = $page->hasMorePages() ? self::control($query) : self::controlFromOrders($page->getCollection());
        }

        return ['rows' => $page->getCollection()->map(fn (Order $order) => [
            'id' => $order->id, 'receiptNumber' => $order->receipt_number, 'createdAt' => $order->created_at->toISOString(),
            'postedAt' => CarbonImmutable::parse($order->posted_at ?? $order->created_at, 'UTC')->toISOString(),
            'cashierName' => $order->cashier_name, 'customerName' => $order->customer_name, 'status' => $order->status,
            'cashSessionId' => $order->cash_session_id, 'refundOfOrderId' => $order->refund_of_order_id, 'total' => $order->total,
            'refundedAmount' => $order->refunded_amount, 'matchedAmount' => round((float) $order->matched_amount * $order->match_sign, 2),
            'methods' => $order->payments->pluck('method')->unique()->values(),
        ])->values(), 'control' => $control, 'nextCursor' => $page->nextCursor()?->encode()];
    }

    public static function csv(Builder $query, Store $store, Request $request): Response
    {
        abort_unless($request->user()->tokenCan('reports.read'), 403);
        $zone = StoreTime::timezone($store);
        $control = self::control($query);
        $csv = new CsvDocument;
        $csv->row(['receiptNumber', 'postedAt', 'cashier', 'customer', 'status', 'kind', 'total', 'matchedAmount', 'currency']);
        foreach ($query->lazyByIdDesc(1000, 'orders.id', 'id') as $order) {
            $csv->row([$order->receipt_number, CarbonImmutable::parse($order->posted_at ?? $order->created_at, 'UTC')->setTimezone($zone)->toIso8601String(),
                $order->cashier_name, $order->customer_name, $order->status, $order->refund_of_order_id ? 'return' : ($order->status === 'voided' && $order->entry_sign <= 0 ? 'void' : 'sale'),
                $order->total, (float) $order->matched_amount * $order->match_sign, $order->seller_snapshot['currency'] ?? 'UNKNOWN']);
        }

        return $csv->reportResponse($store, 'receipts-'.StoreTime::today($store).'.csv', ['control' => $control]);
    }

    private static function controlFromOrders(Collection $orders): array
    {
        $sales = $amount = 0;
        foreach ($orders as $order) {
            // An explicit void match can count toward matchedAmount with zero net sales.
            $sales += (int) $order->entry_sign * Money::cents($order->total);
            $amount += (int) $order->match_sign * Money::cents($order->matched_amount);
        }

        return ['receipts' => $orders->count(), 'netSales' => Money::decimal($sales), 'matchedAmount' => Money::decimal($amount)];
    }

    private static function control(Builder $query): array
    {
        $total = DB::query()->fromSub($query, 'receipts')->selectRaw('COUNT(*) AS receipts,
            SUM(entry_sign * total) AS sales,
            SUM(match_sign * matched_amount) AS amount')->first();

        return ['receipts' => (int) $total->receipts, 'netSales' => round((float) $total->sales, 2), 'matchedAmount' => round((float) $total->amount, 2)];
    }
}
