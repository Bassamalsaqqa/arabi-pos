<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\Tenant;
use App\Support\BillingCalendar;
use App\Support\Money;
use App\Support\PlatformCollections;
use App\Support\StoreTime;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

final class PlatformCollectionsController extends Controller
{
    public function __invoke(Request $request): JsonResponse
    {
        $today = BillingCalendar::today();
        $rules = [
            'from' => ['required_with:to', 'date_format:Y-m-d'],
            'to' => ['required_with:from', 'date_format:Y-m-d', 'after_or_equal:from', 'before_or_equal:'.$today->toDateString()],
            'tenantId' => ['sometimes', 'required', 'ulid'],
            'limit' => ['sometimes', 'required', 'integer', 'between:1,50'],
            'before' => ['sometimes', 'required', 'string', 'max:100'],
        ];
        if (array_diff_key($request->query(), $rules)) {
            throw ValidationException::withMessages(['scope' => ['Choose a company or all companies.']]);
        }
        $filters = $request->validate($rules);
        $from = $filters['from'] ?? $today->startOfMonth()->toDateString();
        $to = $filters['to'] ?? $today->toDateString();
        if (StoreTime::days(BillingCalendar::day($from), BillingCalendar::day($to)) > 31) {
            throw ValidationException::withMessages(['to' => ['Choose up to 31 days.']]);
        }

        return response()->json(['data' => DB::transaction(fn () => $this->statement($from, $to, $today->toDateString(), $filters))])
            ->header('Cache-Control', 'private, no-store');
    }

    private function statement(string $from, string $to, string $today, array $filters): array
    {
        $entries = PlatformCollections::entries($from, $to)->join('platform_invoices as bill', 'bill.id', 'entry.invoice_id');
        $company = null;
        if (isset($filters['tenantId'])) {
            $shop = Tenant::findOrFail($filters['tenantId'], ['id', 'name', 'name_ar', 'company_code']);
            $entries->where('bill.tenant_id', $shop->id);
            $company = ['id' => $shop->id, 'name' => $shop->name, 'nameAr' => $shop->name_ar, 'companyCode' => $shop->company_code];
        }
        $totals = PlatformCollections::totals($entries);
        $scope = $from.':'.$to.':'.($company['id'] ?? 'all').':';
        if (isset($filters['before'])) {
            $cursor = $filters['before'];
            $id = substr($cursor, strlen($scope));
            $date = str_starts_with($cursor, $scope) && Str::isUlid($id)
                ? (clone $entries)->where('entry.id', $id)->value('entry.effective_date') : null;
            if (! $date) {
                throw ValidationException::withMessages(['before' => ['Choose a page in this statement.']]);
            }
            $entries->where(fn ($older) => $older->where('entry.effective_date', '<', $date)
                ->orWhere(fn ($same) => $same->where('entry.effective_date', $date)->where('entry.id', '<', $id)));
        }
        $limit = (int) ($filters['limit'] ?? 25);
        $page = $entries->leftJoin('tenants as shop', fn ($join) => $join->on('shop.id', 'bill.tenant_id')->whereNull('shop.deleted_at'))
            ->leftJoin('platform_invoice_events as prior', 'prior.id', 'entry.related_payment_id')
            ->leftJoin('platform_invoices as source', fn ($join) => $join->on('source.id', 'prior.invoice_id')
                ->on('source.tenant_id', 'bill.tenant_id'))
            ->orderByDesc('entry.effective_date')->orderByDesc('entry.id')->limit($limit + 1)
            ->select(['entry.id', 'entry.kind', 'entry.effective_date', 'entry.recorded_at', 'entry.payment_method',
                'bill.id as invoice_id', 'bill.invoice_number', 'bill.tenant_id', 'shop.name', 'shop.name_ar', 'shop.company_code',
                'prior.id as prior_id', 'source.id as source_id', 'source.invoice_number as source_number'])
            ->selectRaw(PlatformCollections::SIGNED_CENTS.' as cents')->get();
        $rows = $page->take($limit)->map(fn ($row) => [
            'id' => $row->id, 'date' => substr($row->effective_date, 0, 10), 'kind' => $row->kind, 'amount' => Money::decimal((int) $row->cents),
            'recordedAt' => CarbonImmutable::parse($row->recorded_at, 'UTC')->toISOString(), 'method' => $row->payment_method,
            'invoiceId' => $row->invoice_id, 'invoiceNumber' => $row->invoice_number, 'tenantId' => $row->tenant_id,
            'name' => $row->name, 'nameAr' => $row->name_ar, 'companyCode' => $row->company_code,
            'relatedPaymentId' => $row->source_id ? $row->prior_id : null,
            'relatedInvoiceId' => $row->source_id, 'relatedInvoiceNumber' => $row->source_number,
        ]);

        return [
            'from' => $from, 'to' => $to, 'asOf' => $today, 'timezone' => StoreTime::DEFAULT_TIMEZONE,
            'currency' => 'ILS', 'company' => $company, ...$totals, 'rows' => $rows,
            'nextCursor' => $page->count() > $limit ? $scope.$rows->last()['id'] : null,
        ];
    }
}
