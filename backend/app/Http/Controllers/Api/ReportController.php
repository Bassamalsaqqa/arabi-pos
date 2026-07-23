<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

class ReportController extends Controller
{
    public function daily(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('reports.read') || $request->user()->tokenCan('pos.sell'), 403);
        $date = $this->date($request);

        return response()->json(['data' => $this->summary($store, $date)]);
    }

    public function dailyCsv(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('reports.read'), 403);
        $date = $this->date($request);
        $summary = $this->summary($store, $date);
        $stream = fopen('php://temp', 'r+');
        fputcsv($stream, ['metric', 'value']);
        foreach (['totalSales', 'totalOrders', 'totalCash', 'totalCard', 'totalDebt', 'totalDiscount', 'totalExpenses', 'estimatedProfit'] as $metric) {
            fputcsv($stream, [$metric, $summary[$metric]]);
        }
        fputcsv($stream, []);
        fputcsv($stream, ['productId', 'name', 'quantity', 'total']);
        foreach ($summary['topProducts'] as $product) {
            fputcsv($stream, [$product['productId'], $this->spreadsheetSafe($product['name']), $product['quantity'], $product['total']]);
        }
        fputcsv($stream, []);
        fputcsv($stream, ['discountReasonCode', 'count', 'amount']);
        foreach ($summary['discountBreakdown'] as $discount) {
            fputcsv($stream, [$discount['reasonCode'], $discount['count'], $discount['amount']]);
        }
        rewind($stream);
        $content = stream_get_contents($stream);
        fclose($stream);

        return response()->json(['data' => [
            'filename' => 'daily-report-'.$date->format('Y-m-d').'.csv',
            'content' => "\xEF\xBB\xBF".$content,
        ]]);
    }

    private function summary(Store $store, CarbonImmutable $date): array
    {
        $orders = $store->orders()->with(['items', 'payments'])
            ->whereDate('created_at', $date->toDateString())->where('status', '!=', 'voided')->get();
        $financialOrders = $orders->whereIn('status', ['completed', 'refunded', 'partially_refunded']);
        $saleOrders = $financialOrders->whereNull('refund_of_order_id');
        $payments = $financialOrders->flatMap(fn ($order) => $order->payments);
        $expenses = $store->expenses()->whereDate('created_at', $date->toDateString())->sum('amount');
        $items = $financialOrders->flatMap(fn ($order) => $order->items);
        $margin = $items->sum(fn ($item) => (float) $item->line_total - (float) $item->discount_share - ((float) $item->unit_cost_snapshot * (float) $item->quantity)
        );
        $topProducts = $items->whereNotNull('product_id')->groupBy('product_id')
            ->map(fn ($items, $productId) => [
                'productId' => $productId, 'name' => $items->first()->name,
                'quantity' => round((float) $items->sum('quantity'), 3),
                'total' => round((float) $items->sum(fn ($item) => (float) $item->line_total - (float) $item->discount_share), 2),
            ])->filter(fn (array $item) => $item['quantity'] > 0)
            ->sortByDesc('quantity')->take(5)->values();
        $sumPayments = fn (string $method): float => round((float) $payments->where('method', $method)->sum('amount'), 2);
        $discountBreakdown = collect();
        foreach ($saleOrders as $order) {
            $lineDiscount = $order->items->sum('line_discount');
            if ($order->discount_reason_code && (float) $order->discount > (float) $lineDiscount) {
                $discountBreakdown->push([
                    'reasonCode' => $order->discount_reason_code,
                    'amount' => round((float) $order->discount - (float) $lineDiscount, 2),
                    'count' => 1,
                ]);
            }
            foreach ($order->items->whereNotNull('discount_reason_code') as $item) {
                $discountBreakdown->push([
                    'reasonCode' => $item->discount_reason_code,
                    'amount' => round((float) $item->line_discount, 2),
                    'count' => 1,
                ]);
            }
        }
        $discountBreakdown = $discountBreakdown->groupBy('reasonCode')->map(fn ($rows, $reason) => [
            'reasonCode' => $reason,
            'amount' => round((float) $rows->sum('amount'), 2),
            'count' => $rows->sum('count'),
        ])->values();

        return [
            'date' => $date->startOfDay()->toISOString(),
            'totalSales' => round((float) $financialOrders->sum('total'), 2),
            'totalOrders' => $saleOrders->count(),
            'totalCash' => $sumPayments('cash'), 'totalCard' => $sumPayments('card'),
            'totalDebt' => $sumPayments('debt'), 'totalDiscount' => round((float) $saleOrders->sum('discount'), 2),
            'totalExpenses' => round((float) $expenses, 2),
            'estimatedProfit' => round($margin - (float) $expenses, 2),
            'topProducts' => $topProducts,
            'discountBreakdown' => $discountBreakdown,
        ];
    }

    private function date(Request $request): CarbonImmutable
    {
        $value = (string) $request->query('date', now()->toDateString());
        try {
            $date = CarbonImmutable::createFromFormat('!Y-m-d', $value, config('app.timezone'));
        } catch (\Throwable) {
            $date = null;
        }
        if (! $date || $date->format('Y-m-d') !== $value) {
            throw ValidationException::withMessages(['date' => ['Date must use YYYY-MM-DD format.']]);
        }

        return $date;
    }

    private function spreadsheetSafe(string $value): string
    {
        return preg_match('/^[=+\-@]/', ltrim($value)) ? "'".$value : $value;
    }
}
