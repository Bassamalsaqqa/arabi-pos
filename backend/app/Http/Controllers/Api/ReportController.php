<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Support\ReportingService;
use App\Support\StoreTime;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

class ReportController extends Controller
{
    public function __construct(private readonly ReportingService $reports) {}

    public function daily(Request $request, Store $store): JsonResponse
    {
        $this->authorizeRead($request);
        $date = $this->date((string) $request->query('date', StoreTime::today($store)), 'date', $store);
        $report = $this->reports->report($store, $date, $date);
        $summary = $report['summary'];

        return response()->json(['data' => [
            'date' => $date->startOfDay()->toISOString(),
            'totalSales' => $summary['netSales'], 'totalOrders' => $summary['orderCount'],
            'totalCash' => $report['payments']->firstWhere('method', 'cash')['amount'],
            'totalCard' => $report['payments']->firstWhere('method', 'card')['amount'],
            'totalDebt' => $report['payments']->firstWhere('method', 'debt')['amount'],
            'totalDiscount' => $summary['discountAmount'], 'totalExpenses' => $summary['expenseAmount'],
            'estimatedProfit' => $summary['estimatedProfit'],
            'topProducts' => $report['products']->take(5)->map(fn (array $row) => [
                'productId' => $row['id'], 'name' => $row['name'],
                'quantity' => $row['quantity'], 'total' => $row['sales'],
            ])->values(),
            'discountBreakdown' => $report['discounts'],
        ]]);
    }

    public function range(Request $request, Store $store): JsonResponse
    {
        $this->authorizeRead($request);
        [$from, $to] = $this->rangeDates($request, $store);

        return response()->json(['data' => $this->reports->report($store, $from, $to)]);
    }

    public function dailyCsv(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('reports.read'), 403);
        $date = $this->date((string) $request->query('date', StoreTime::today($store)), 'date', $store);
        $report = $this->reports->report($store, $date, $date);
        $summary = $report['summary'];
        $payments = $report['payments']->keyBy('method');
        $stream = fopen('php://temp', 'r+');
        fputcsv($stream, ['metric', 'value']);
        foreach ([
            'totalSales' => $summary['netSales'],
            'totalOrders' => $summary['orderCount'],
            'totalCash' => $payments->get('cash')['amount'],
            'totalCard' => $payments->get('card')['amount'],
            'totalDebt' => $payments->get('debt')['amount'],
            'totalDiscount' => $summary['discountAmount'],
            'totalExpenses' => $summary['expenseAmount'],
            'estimatedProfit' => $summary['estimatedProfit'],
        ] as $metric => $value) {
            fputcsv($stream, [$metric, $value]);
        }
        fputcsv($stream, []);
        fputcsv($stream, ['productId', 'name', 'quantity', 'total']);
        foreach ($report['products']->take(5) as $product) {
            fputcsv($stream, [$product['id'], $this->spreadsheetSafe($product['name']), $product['quantity'], $product['sales']]);
        }
        fputcsv($stream, []);
        fputcsv($stream, ['discountReasonCode', 'count', 'amount']);
        foreach ($report['discounts'] as $discount) {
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

    public function rangeCsv(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('reports.read'), 403);
        [$from, $to] = $this->rangeDates($request, $store);

        return $this->csvResponse($this->reports->report($store, $from, $to), 'sales-report-'.$from->format('Y-m-d').'-'.$to->format('Y-m-d').'.csv');
    }

    private function csvResponse(array $report, string $filename): JsonResponse
    {
        $stream = fopen('php://temp', 'r+');
        fputcsv($stream, ['from', $report['range']['from'], 'to', $report['range']['to']]);
        fputcsv($stream, []);
        fputcsv($stream, ['metric', 'value', 'previous', 'changePercent']);
        foreach ($report['summary'] as $metric => $value) {
            fputcsv($stream, [$metric, $value, $report['comparison']['summary'][$metric], $report['comparison']['changes'][$metric]]);
        }
        foreach ([
            'payments' => ['method', 'amount'],
            'products' => ['id', 'name', 'quantity', 'sales', 'margin'],
            'categories' => ['id', 'name', 'quantity', 'sales', 'margin'],
            'hours' => ['hour', 'sales', 'orders'],
            'cashiers' => ['cashierId', 'name', 'sales', 'orders', 'refunds', 'discountAmount'],
            'discounts' => ['reasonCode', 'count', 'amount'],
        ] as $section => $columns) {
            fputcsv($stream, []);
            fputcsv($stream, [$section]);
            fputcsv($stream, $columns);
            foreach ($report[$section] as $row) {
                fputcsv($stream, array_map(fn (string $column) => is_string($row[$column] ?? null)
                    ? $this->spreadsheetSafe($row[$column]) : ($row[$column] ?? null), $columns));
            }
        }
        fputcsv($stream, []);
        fputcsv($stream, ['exceptions']);
        fputcsv($stream, ['type', 'severity', 'entityId', 'value', 'occurredAt']);
        foreach ($report['exceptions']['items'] as $row) {
            fputcsv($stream, [$row['type'], $row['severity'], $row['entityId'], $row['value'], $row['occurredAt']]);
        }
        rewind($stream);
        $content = stream_get_contents($stream);
        fclose($stream);

        return response()->json(['data' => ['filename' => $filename, 'content' => "\xEF\xBB\xBF".$content]]);
    }

    private function rangeDates(Request $request, Store $store): array
    {
        $timezone = StoreTime::timezone($store);
        $today = CarbonImmutable::now($timezone);
        $from = $this->date((string) $request->query('from', $today->startOfMonth()->toDateString()), 'from', $store);
        $to = $this->date((string) $request->query('to', $today->toDateString()), 'to', $store);
        if ($from->greaterThan($to)) {
            throw ValidationException::withMessages(['from' => ['From date must be on or before to date.']]);
        }
        if ($from->diffInDays($to) > 365) {
            throw ValidationException::withMessages(['to' => ['Report range cannot exceed 366 days.']]);
        }

        return [$from, $to];
    }

    private function date(string $value, string $field, Store $store): CarbonImmutable
    {
        try {
            $date = CarbonImmutable::createFromFormat('!Y-m-d', $value, StoreTime::timezone($store));
        } catch (\Throwable) {
            $date = null;
        }
        if (! $date || $date->format('Y-m-d') !== $value) {
            throw ValidationException::withMessages([$field => ['Date must use YYYY-MM-DD format.']]);
        }

        return $date;
    }

    private function authorizeRead(Request $request): void
    {
        abort_unless($request->user()->tokenCan('reports.read') || $request->user()->tokenCan('pos.sell'), 403);
    }

    private function spreadsheetSafe(string $value): string
    {
        return preg_match('/^[=+\-@]/', ltrim($value)) ? "'".$value : $value;
    }
}
