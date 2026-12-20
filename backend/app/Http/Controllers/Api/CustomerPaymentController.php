<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Customer;
use App\Models\CustomerDebtMovement;
use App\Models\CustomerPaymentSequence;
use App\Models\Store;
use App\Support\CashDrawerLedger;
use App\Support\CustomerAccountService;
use App\Support\Money;
use App\Support\PosPayload;
use App\Support\Posting;
use App\Support\RegisterContext;
use App\Support\StoreDefaults;
use App\Support\StoreTime;
use App\Support\TicketInput;
use App\Support\TicketRecovery;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final class CustomerPaymentController extends Controller
{
    public function __construct(private readonly CashDrawerLedger $ledger, private readonly CustomerAccountService $accounts) {}

    public function opening(Request $request, Store $store, string $customerId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('expenses.write'), 403);
        $data = $request->validate([
            'amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'],
            'effectiveDate' => ['required', 'date_format:Y-m-d', 'before_or_equal:'.StoreTime::today($store)],
            'note' => ['required', 'string', 'max:500'],
        ]);

        return $this->post($request, $store, $customerId, 'opening', $data);
    }

    public function payment(Request $request, Store $store, string $customerId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $data = $request->validate([
            'amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'],
            'method' => ['required', Rule::in(['cash', 'card', 'transfer'])],
            'expectedRegisterId' => ['sometimes', 'nullable', 'ulid'],
            'cashSessionId' => ['exclude_unless:method,cash', 'required', 'string'],
            'terminalConfirmed' => ['exclude_unless:method,card', 'accepted'],
            'terminalReference' => ['exclude_unless:method,card', 'nullable', 'string', 'max:100'],
            'note' => ['nullable', 'string', 'max:2000'],
        ]);

        return $this->post($request, $store, $customerId, 'collection', $data);
    }

    public function reprint(Request $request, Store $store, string $customerId, string $movementId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('pos.sell'), 403);
        $entry = CustomerDebtMovement::where('store_id', $store->id)->where('customer_id', $customerId)
            ->whereNotNull('reference_number')->whereKey($movementId)->firstOrFail();
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $request->user()->id, 'action' => 'customer_debt.reprint_requested',
            'target_type' => 'customer_debt_movement', 'target_id' => $entry->id,
            'metadata' => ['referenceNumber' => $entry->reference_number],
            'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
        ]);

        return response()->json(['data' => ['ok' => true]]);
    }

    public function reverse(Request $request, Store $store, string $customerId, string $movementId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('expenses.write'), 403);
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:500'],
            'expectedRegisterId' => ['sometimes', 'nullable', 'ulid'],
            'terminalConfirmed' => ['sometimes', 'accepted'],
            'terminalReference' => ['nullable', 'string', 'max:100'],
        ]);

        return $this->post($request, $store, $customerId, 'collection_reversal', $data, $movementId);
    }

    private function post(Request $request, Store $store, string $customerId, string $source, array $data, ?string $movementId = null): JsonResponse
    {
        $key = TicketInput::key($request);
        $hash = Posting::hash($request, "$source/$customerId/$movementId", $data);
        [$entry, $created] = DB::transaction(function () use ($request, $store, $customerId, $source, $movementId, $data, $key, $hash) {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $existing = CustomerDebtMovement::where('store_id', $store->id)->where('idempotency_key', $key)->first();
            if ($existing) {
                Posting::assertRetry($existing->request_hash, $hash);

                return [$existing, false];
            }

            $user = $request->user();
            $kind = $source === 'collection' ? 'collection' : 'reversal';
            if ($source !== 'opening') {
                TicketRecovery::ensureOpen($store, $kind, $user->id, $key);
                RegisterContext::forTicket($user, $store, $data);
            }
            $customer = $store->customers()->whereKey($customerId)->where('active', true)->lockForUpdate()->firstOrFail();
            $original = $movementId ? $this->reversible($store, $customer, $movementId, $request) : null;
            $method = $original?->method ?? $data['method'] ?? null;
            if ($request->attributes->has('settlement') && ! in_array($method, ['cash', 'card', 'transfer'], true)) {
                throw ValidationException::withMessages(['method' => ['Check the original collection or return.']]);
            }
            $tenders = array_replace(StoreDefaults::settings($store)['payments'], $store->settings['payments'] ?? []);
            if ($source === 'collection' && in_array($method, ['cash', 'card'], true) && ! $tenders[$method.'Enabled']) {
                throw ValidationException::withMessages(['method' => ['This collection method is disabled.']]);
            }
            $session = $method === 'cash'
                ? $this->ledger->active($store, $user, $original?->cash_session_id ?? $data['cashSessionId'] ?? null)
                : null;
            $amount = Money::cents($original?->amount ?? $data['amount']);
            $prior = Money::cents($customer->total_debt);
            if ($source === 'opening' && ($prior || $customer->debtMovements()->exists())) {
                throw ValidationException::withMessages(['customerId' => ['An opening balance must be the first account entry.']]);
            }
            $collect = $source === 'collection';
            $balance = $prior + ($collect ? -$amount : $amount);
            if ($balance < 0 || $balance > Money::MAX_CENTS) {
                throw ValidationException::withMessages(['amount' => ['The amount exceeds the available balance.']]);
            }
            $receipt = [
                'customerName' => $customer->name, 'operatorName' => $user->name, 'branchName' => $store->name,
                'originalReference' => $original?->reference_number,
                'invoices' => $collect ? $this->accounts->collectionSources($customer, $amount) : [],
            ];
            $customer->update(['total_debt' => Money::decimal($balance)]);
            $opening = $source === 'opening';
            $entry = $customer->debtMovements()->create([
                'currency' => $original ? $original->currency : $store->currency,
                'store_id' => $store->id, 'created_by_user_id' => $user->id,
                'idempotency_key' => $key, 'request_hash' => $hash,
                'receipt_snapshot' => $receipt, 'reference_number' => $this->nextReference($store, $source),
                'source' => $source, 'method' => $method, 'type' => $collect ? 'payment' : 'charge',
                'effective_date' => $data['effectiveDate'] ?? StoreTime::today($store),
                'due_at' => $opening ? CarbonImmutable::parse($data['effectiveDate'], StoreTime::timezone($store))
                    ->addDays((int) $customer->payment_terms_days)->endOfDay()->utc() : null,
                'cash_session_id' => $session?->id, 'reversal_of_id' => $movementId,
                'terminal_reference' => $method === 'card' ? ($data['terminalReference'] ?? null) : null,
                'amount' => Money::decimal($amount), 'balance_after' => Money::decimal($balance),
                'note' => $data['reason'] ?? $data['note'] ?? null,
            ]);
            if ($session) {
                $this->ledger->record($session, $source, Money::decimal($collect ? $amount : -$amount),
                    'customer_debt_movement', $entry->id, $user, reasonNote: $entry->reference_number,
                    registerId: $user->currentAccessToken()?->register_id);
            }
            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $user->id, 'action' => 'customer_debt.'.($collect ? 'payment' : $source),
                'target_type' => 'customer', 'target_id' => $customer->id,
                'reconciled_ticket' => $opening ? null : TicketRecovery::key($kind, $user->id, $key),
                'metadata' => ['amount' => $entry->amount, 'balanceAfter' => $entry->balance_after, 'method' => $method,
                    'subjectId' => $customer->id, 'result' => 'posted', 'documentId' => $entry->id, 'number' => $entry->reference_number,
                    'registerId' => $user->currentAccessToken()?->register_id,
                    'movementId' => $entry->id, 'reversalOfId' => $movementId, 'cashSessionId' => $session?->id],
                'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
            ]);

            return [$entry->setRelation('customer', $customer), true];
        }, 3);

        return response()->json(['data' => PosPayload::debt($entry)], $created ? 201 : 200);
    }

    private function reversible(Store $store, Customer $customer, string $id, Request $request): CustomerDebtMovement
    {
        // A later settlement or linked refund may already rely on this FIFO allocation.
        $last = $customer->debtMovements()->where('store_id', $store->id)->latest()->orderByDesc('id')->lockForUpdate()->first();
        if ($last?->id !== $id || ! $this->accounts->canReverse($store, $customer, $last)) {
            throw ValidationException::withMessages(['movement' => ['The collection is closed or another entry depends on it.']]);
        }
        if ($last->method === 'card' && ! $request->boolean('terminalConfirmed')) {
            throw ValidationException::withMessages(['terminalConfirmed' => ['Confirm the refund on the card terminal.']]);
        }

        return $last;
    }

    private function nextReference(Store $store, string $source): string
    {
        $sequence = CustomerPaymentSequence::firstOrCreate(['store_id' => $store->id], ['next_number' => 1]);
        $prefix = match ($source) {
            'opening' => 'OB-', 'collection_reversal' => 'CR-', default => 'CP-',
        };
        $reference = $prefix.str_pad((string) $sequence->next_number, 6, '0', STR_PAD_LEFT);
        $sequence->increment('next_number');

        return $reference;
    }
}
