<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Support\AccountantExport;
use App\Support\CsvDocument;
use App\Support\PageCursor;
use App\Support\PeriodLedger;
use App\Support\ReportingService;
use App\Support\StoreTime;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\Response;

class ReportController extends Controller
{
    public function __construct(private readonly ReportingService $reports) {}

    public function daily(Request $request, Store $store): JsonResponse
    {
        $date = $this->date($request, $store);

        return response()->json(['data' => $this->reports->daily($store, $date)]);
    }

    public function exceptions(Request $request, Store $store): JsonResponse
    {
        $date = $this->date($request, $store);

        return response()->json(['data' => $this->reports->exceptions($store, $date, $request->boolean('dashboard'))]);
    }

    public function range(Request $request, Store $store): JsonResponse
    {
        [$from, $to] = $this->rangeDates($request, $store);

        return response()->json(['data' => $this->reports->report($store, $from, $to)]);
    }

    public function entries(Request $request, Store $store): JsonResponse
    {
        [$from, $to] = $this->rangeDates($request, $store);
        $type = $request->validate(['type' => ['required', 'string', 'in:supplier,expense,collection,cash_collection']])['type'];
        $period = new PeriodLedger($store, StoreTime::rangeBoundsUtc($store, $from, $to));
        $cursor = PageCursor::read($request, 'posted_at', 'entry_id', 'kind');

        return response()->json(['data' => $period->entries($type, $cursor)]);
    }

    public function dailyCsv(Request $request, Store $store): Response
    {
        $date = $this->date($request, $store);
        $daily = $this->reports->daily($store, $date, true);
        $csv = new CsvDocument;
        $csv->row(['metric', 'value']);
        foreach (['totalSales', 'totalOrders', 'totalCash', 'totalCard', 'totalDebt', 'totalCredit',
            'totalDiscount', 'totalExpenses', 'estimatedProfit'] as $metric) {
            $csv->row([$metric, $daily[$metric]]);
        }
        foreach ($daily['summary'] as $key => $value) {
            if ($key !== 'estimatedProfit') {
                $csv->row([$key, $value]);
            }
        }
        $csv->row();
        $csv->rows(['productId', 'name', 'quantity', 'total', 'nameAr', 'unit'], $daily['topProducts']);
        $csv->row();
        $csv->rows(['reasonCode', 'count', 'amount'], $daily['discountBreakdown']);

        return $csv->reportResponse($store, 'daily-report-'.$date->toDateString().'.csv');
    }

    public function rangeCsv(Request $request, Store $store): Response
    {
        [$from, $to] = $this->rangeDates($request, $store);
        $report = $this->reports->report($store, $from, $to, true);
        $csv = new CsvDocument;
        $csv->row(['from', $from->toDateString(), 'to', $to->toDateString(), 'timezone', StoreTime::timezone($store)]);
        $csv->row();
        $csv->row(['metric', 'value', 'previous', 'changePercent']);
        foreach ($report['summary'] as $metric => $value) {
            $csv->row([$metric, $value, $report['comparison']['summary'][$metric], $report['comparison']['changes'][$metric]]);
        }
        foreach ([
            'payments' => ['method', 'amount'],
            'products' => ['id', 'name', 'quantity', 'sales', 'margin', 'nameAr', 'unit'],
            'categories' => ['id', 'name', 'quantity', 'sales', 'margin', 'nameAr', 'unit'],
            'hours' => ['hour', 'sales', 'orders'],
            'cashiers' => ['cashierId', 'name', 'sales', 'orders', 'refunds', 'discountAmount'],
            'discounts' => ['reasonCode', 'count', 'amount'],
            'exceptions' => ['type', 'severity', 'entityId', 'label', 'value', 'occurredAt', 'scope', 'nameAr', 'unit'],
        ] as $section => $columns) {
            $csv->row();
            $csv->row([$section]);
            $csv->rows($columns, $section === 'exceptions' ? $report['exceptions']['items'] : $report[$section]);
        }

        return $csv->reportResponse($store, 'sales-report-'.$from->toDateString().'-'.$to->toDateString().'.csv');
    }

    public function accountantCsv(Request $request, Store $store): Response
    {
        [$from, $to] = $this->rangeDates($request, $store);

        return AccountantExport::for($store, $from, $to, $request->boolean('controls'));
    }

    private function rangeDates(Request $request, Store $store): array
    {
        abort_unless($request->user()->tokenCan('reports.read'), 403);
        $today = CarbonImmutable::now(StoreTime::timezone($store));
        $from = StoreTime::date($store, $request->query('from', $today->startOfMonth()->toDateString()), 'from');
        $to = StoreTime::date($store, $request->query('to', $today->toDateString()), 'to');
        $days = StoreTime::days($from, $to);
        if ($days < 1) {
            throw ValidationException::withMessages(['from' => ['From date must be on or before to date.']]);
        }
        if ($days > 366) {
            throw ValidationException::withMessages(['to' => ['Report range cannot exceed 366 days.']]);
        }

        return [$from, $to];
    }

    private function date(Request $request, Store $store): CarbonImmutable
    {
        abort_unless($request->user()->tokenCan('reports.read'), 403);

        return StoreTime::date($store, $request->query('date', StoreTime::today($store)));
    }
}
