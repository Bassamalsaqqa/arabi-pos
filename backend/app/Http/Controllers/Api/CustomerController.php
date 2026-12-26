<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\CardReturnClaim;
use App\Models\CollectionReturnClaim;
use App\Models\Customer;
use App\Models\Store;
use App\Support\CollectionCorrection;
use App\Support\CustomerAccountService;
use App\Support\CustomerStatementPage;
use App\Support\Money;
use App\Support\PageCursor;
use App\Support\PosPayload;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class CustomerController extends Controller
{
    public function index(Request $request, Store $store, CustomerAccountService $accounts): JsonResponse
    {
        $request->validate(['search' => ['nullable', 'string', 'max:180'], 'id' => ['nullable', 'string']]);
        $query = $store->customers();
        $picker = $request->boolean('picker');
        if ($picker) {
            abort_unless($request->user()->tokenCan('pos.sell'), 403);
        }
        if ($picker || ! $request->boolean('includeArchived')) {
            $query->where('active', true);
        }
        if ($request->filled('id')) {
            $query->whereKey($request->string('id')->toString());
        }
        if (($search = trim((string) $request->query('search'))) !== '') {
            $query->where(function (Builder $builder) use ($search, $picker) {
                $builder->where('name', 'like', "%{$search}%")->orWhere('phone', 'like', "%{$search}%");
                if ($picker) {
                    $builder->orWhereRaw('upper(substr(id, -6)) = ?', [strtoupper(ltrim($search, '#'))]);
                } else {
                    $builder->orWhere('email', 'like', "%{$search}%");
                }
            });
        }
        $query->orderBy('name')->orderBy('id');
        if ($picker && $request->boolean('page')) {
            $page = $query->cursorPaginate(20, ['id', 'name', 'phone'], 'cursor', PageCursor::read($request, 'name', 'id'));

            return response()->json(['data' => [
                'rows' => $page->getCollection()->map(fn (Customer $customer) => $customer->only('id', 'name', 'phone'))->values(),
                'nextCursor' => $page->nextCursor()?->encode(),
            ]]);
        }
        if ($picker) {
            $customers = $query->limit(20)->get([
                'id', 'store_id', 'name', 'phone', 'active', 'credit_limit', 'payment_terms_days', 'total_debt', 'store_credit_balance',
            ]);

            return response()->json(['data' => $customers->map(PosPayload::customer(...))->values()]);
        }

        $paginated = $request->boolean('page');
        $cursor = $paginated ? PageCursor::read($request, 'name', 'id') : null;
        [$customers, $nextCursor] = DB::transaction(function () use ($accounts, $query, $store, $paginated, $cursor): array {
            $asOf = now();
            $page = $paginated ? $query->cursorPaginate(40, ['*'], 'cursor', $cursor) : null;
            $rows = $page?->getCollection() ?? $query->limit(500)->get();

            return [$accounts->enrich($rows, $store, $asOf), $page?->nextCursor()?->encode()];
        });
        $rows = $customers->map(PosPayload::customer(...))->values();

        return response()->json(['data' => $paginated ? ['rows' => $rows, 'nextCursor' => $nextCursor] : $rows]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $data = $this->validateCustomer($request);
        $customer = $store->customers()->create([...$data, 'total_debt' => 0, 'active' => true]);

        return response()->json(['data' => PosPayload::customer($customer)], 201);
    }

    public function show(Request $request, Store $store, string $customerId, CustomerAccountService $accounts): JsonResponse
    {
        $data = DB::transaction(function () use ($request, $store, $customerId, $accounts): array {
            $asOf = now();
            $customer = $store->customers()->whereKey($customerId)->firstOrFail();
            $accounts->enrich(collect([$customer]), $store, $asOf);
            $movements = CustomerStatementPage::read($store, $customer, 'movements');
            $credit = CustomerStatementPage::read($store, $customer, 'storeCreditMovements');
            $orders = CustomerStatementPage::read($store, $customer, 'orders');
            $latest = $movements->entries->first();
            $pending = $latest && CollectionReturnClaim::pending($store, $customerId);
            $reversible = ! $pending && $latest && $request->user()->tokenCan('expenses.write') && $accounts->canReverse($store, $customer, $latest);

            return [
                'customer' => PosPayload::customer($customer),
                'movements' => $movements->rows(),
                'reversibleId' => $reversible ? $latest->id : null, 'returnPending' => $pending,
                'correctableId' => $reversible && CollectionCorrection::eligible($store, $latest, $asOf->toImmutable())
                    && ! CardReturnClaim::pending($store)->where('customer_id', $customerId)->exists() ? $latest->id : null,
                'storeCreditMovements' => $credit->rows(),
                'orders' => $orders->rows(),
                'nextCursors' => [
                    'movements' => $movements->nextCursor,
                    'storeCreditMovements' => $credit->nextCursor,
                    'orders' => $orders->nextCursor,
                ],
            ];
        });

        return response()->json(['data' => $data]);
    }

    public function statement(Request $request, Store $store, string $customerId, string $section): JsonResponse
    {
        $customer = $store->customers()->whereKey($customerId)->firstOrFail();
        $page = CustomerStatementPage::read($store, $customer, $section, $request);

        return response()->json(['data' => ['rows' => $page->rows(), 'nextCursor' => $page->nextCursor]]);
    }

    public function update(Request $request, Store $store, string $customerId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);

        return DB::transaction(function () use ($request, $store, $customerId) {
            $customer = $store->customers()->whereKey($customerId)->lockForUpdate()->firstOrFail();
            CardReturnClaim::ensureCustomerClear($store, $customerId);
            $before = $customer->only(['name', 'phone', 'email', 'address', 'note', 'credit_limit', 'payment_terms_days']);
            $customer->update($this->validateCustomer($request, $customer));
            $this->audit($request, $store, $customer, 'customer.updated', ['before' => $before]);

            return response()->json(['data' => PosPayload::customer($customer)]);
        });
    }

    public function archive(Request $request, Store $store, string $customerId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $customer = $store->customers()->whereKey($customerId)->firstOrFail();
        CardReturnClaim::ensureCustomerClear($store, $customerId);
        CollectionReturnClaim::ensureClear($store, $customerId);
        if (Money::cents($customer->total_debt) > 0 || Money::cents($customer->store_credit_balance) > 0) {
            throw ValidationException::withMessages(['customer' => ['A customer with outstanding debt or store credit cannot be archived.']]);
        }
        $customer->update(['active' => false]);
        $this->audit($request, $store, $customer, 'customer.archived');

        return response()->json(['data' => PosPayload::customer($customer->fresh())]);
    }

    public function restore(Request $request, Store $store, string $customerId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $customer = $store->customers()->whereKey($customerId)->firstOrFail();
        $customer->update(['active' => true]);
        $this->audit($request, $store, $customer, 'customer.restored');

        return response()->json(['data' => PosPayload::customer($customer->fresh())]);
    }

    public function history(Store $store, string $customerId): JsonResponse
    {
        $customer = $store->customers()->whereKey($customerId)->firstOrFail();

        return response()->json(['data' => $customer->debtMovements()->where('store_id', $store->id)->with('customer:id,name')->latest()->orderByDesc('id')->get()->map(PosPayload::debt(...))->values()]);
    }

    public function balances(Request $request, Store $store, CustomerAccountService $accounts): JsonResponse
    {
        abort_unless($request->user()->tokenCan('reports.read'), 403);
        [$totals, $overdue] = DB::transaction(function () use ($accounts, $store): array {
            // Keep the same aging cutoff even if a due date passes between chunks.
            $asOf = now();

            return [$accounts->totals($store), $accounts->overdue($store, $asOf)];
        });

        return response()->json(['data' => [
            'debt' => round((float) $totals->debt, 2), 'credit' => round((float) $totals->credit, 2),
            'debtors' => (int) $totals->debtors, 'customers' => (int) $totals->customers,
            'overdue' => $overdue,
        ]]);
    }

    public function total(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('reports.read'), 403);

        return response()->json(['data' => round((float) $store->customers()->sum('total_debt'), 2)]);
    }

    private function validateCustomer(Request $request, ?Customer $customer = null): array
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'phone' => ['nullable', 'string', 'max:40'],
            'email' => ['nullable', 'email', 'max:190'],
            'address' => ['nullable', 'string', 'max:500'],
            'note' => ['nullable', 'string', 'max:2000'],
            'creditLimit' => ['nullable', 'numeric', Money::AMOUNT, 'min:0'],
            'paymentTermsDays' => ['sometimes', 'required', 'integer', 'min:0', 'max:365'],
        ], [], [
            'creditLimit' => 'credit limit',
            'paymentTermsDays' => 'payment terms',
        ]);

        $contact = [
            'name' => $data['name'],
            'phone' => $data['phone'] ?? null,
            'email' => $data['email'] ?? null,
            'address' => $data['address'] ?? null,
            'note' => $data['note'] ?? null,
        ];

        // Null grants unlimited credit. A cashier-created contact starts with no credit.
        $canManage = $request->user()->tokenCan('expenses.write');
        $limit = $customer ? $customer->credit_limit : ($canManage ? null : 0);
        $days = $customer?->payment_terms_days ?? 0;
        $terms = [];
        if (array_key_exists('creditLimit', $data)) {
            $current = $limit === null ? null : Money::cents($limit);
            $requested = $data['creditLimit'] === null ? null : Money::cents($data['creditLimit']);
            if ($requested !== $current) {
                abort_unless($canManage, 403);
                $terms['credit_limit'] = $data['creditLimit'];
            }
        }
        if (isset($data['paymentTermsDays']) && (int) $data['paymentTermsDays'] !== $days) {
            abort_unless($canManage, 403);
            $terms['payment_terms_days'] = (int) $data['paymentTermsDays'];
        }

        return $contact + $terms + ($customer ? [] : ['credit_limit' => $limit, 'payment_terms_days' => $days]);
    }

    private function audit(Request $request, Store $store, Customer $customer, string $action, array $metadata = []): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $request->user()->id,
            'action' => $action, 'target_type' => 'customer', 'target_id' => $customer->id,
            'metadata' => $metadata, 'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
        ]);
    }
}
