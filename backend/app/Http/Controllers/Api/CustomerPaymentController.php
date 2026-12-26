<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\CardReturnClaim;
use App\Models\CollectionReturnClaim;
use App\Models\CustomerDebtMovement;
use App\Models\CustomerPaymentSequence;
use App\Models\Store;
use App\Support\CashDrawerLedger;
use App\Support\CollectionCorrection;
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
        if ($request->has('confirmedUnreceived')) {
            // An unreceived collection can never settle a saved tender or a payout claim.
            if ($request->attributes->has('settlement') || $request->except(['reason', 'confirmedUnreceived', 'expectedRegisterId'])) {
                throw ValidationException::withMessages(['movement' => ['Use only the original receipt for a recording error.']]);
            }
            $data = $request->validate([
                'reason' => ['required', 'string', 'max:500'],
                'confirmedUnreceived' => ['required', 'boolean:strict', 'accepted'],
                'expectedRegisterId' => ['present', 'nullable', 'ulid'],
            ]);

            return $this->post($request, $store, $customerId, 'collection_correction', $data, $movementId);
        }

        $data = $request->validate([
            'reason' => ['required', 'string', 'max:500'],
            'claimId' => ['sometimes', 'ulid'], 'fundsReturned' => ['sometimes', 'accepted'],
            'expectedRegisterId' => ['sometimes', 'nullable', 'ulid'],
            'terminalConfirmed' => ['sometimes', 'accepted'],
            'terminalReference' => ['nullable', 'string', 'max:100'],
        ]);

        return $this->post($request, $store, $customerId, 'collection_reversal', $data, $movementId);
    }

    public function recordVerifiedReturn(Request $request, Store $store, CollectionReturnClaim $claim, ?string $reference): void
    {
        $this->post($request, $store, $claim->customer_id, 'collection_reversal', [
            'claimId' => $claim->id, 'reason' => $claim->reason, 'fundsReturned' => true,
            'terminalConfirmed' => $claim->snapshot['method'] === 'card', 'terminalReference' => $reference,
        ], $claim->movement_id, $claim);
    }

    private function post(Request $request, Store $store, string $customerId, string $source, array $data, ?string $movementId = null, ?CollectionReturnClaim $recovery = null): JsonResponse
    {
        $key = $recovery?->command_key ?? TicketInput::key($request);
        $hash = Posting::hash($request, "$source/$customerId/$movementId", $data);
        [$entry, $created] = DB::transaction(function () use ($request, $store, $customerId, $source, $movementId, $data, $key, $hash, $recovery) {
            $store = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $user = $request->user();
            $correction = $source === 'collection_correction';
            if ($correction) {
                // Membership may have changed while waiting for the branch lock.
                $member = $store->users()->whereKey($user->id)->where('users.tenant_id', $store->tenant_id)->where('users.active', true)
                    ->wherePivotIn('role', ['owner', 'manager'])->lockForUpdate()->first();
                abort_unless($member, 403);
            }
            $existing = CustomerDebtMovement::where('store_id', $store->id)->where('idempotency_key', $key)->first();
            if ($existing) {
                Posting::assertRetry($existing->request_hash, $hash);

                return [$existing, false];
            }

            $kind = $source === 'collection' ? 'collection' : 'reversal';
            $operatorId = $recovery?->user_id ?? $user->id;
            if ($source !== 'opening') {
                TicketRecovery::ensureOpen($store, $kind, $operatorId, $key);
                // A checked bank or terminal correction does not require reopening a physical till.
                if (! $recovery || $recovery->cash_session_id) {
                    RegisterContext::forTicket($user, $store, $data);
                }
            }
            $claim = $recovery;
            if ($source === 'collection_reversal' && ! $claim) {
                $claim = CollectionReturnClaim::where('store_id', $store->id)->whereKey($data['claimId'] ?? '')->lockForUpdate()->first();
                if (! $claim || empty($data['fundsReturned'])) {
                    CollectionReturnClaim::conflict();
                }
                $claim->verify($user->id, $user->currentAccessToken()?->register_id, $customerId, $movementId, $key, $data['reason']);
            } elseif (! $claim) {
                CardReturnClaim::ensureCustomerClear($store, $customerId);
                CollectionReturnClaim::ensureClear($store, $customerId);
                if (CollectionReturnClaim::where('store_id', $store->id)->where('command_key', $key)->exists()) {
                    CollectionReturnClaim::conflict();
                }
            }
            $customer = $store->customers()->whereKey($customerId)->where('active', true)->lockForUpdate()->firstOrFail();
            $original = $movementId !== null ? $this->accounts->returnable($store, $customer, $movementId) : null;
            $postedAt = CarbonImmutable::now('UTC');
            if ($correction && ! CollectionCorrection::eligible($store, $original, $postedAt)) {
                throw ValidationException::withMessages(['collectionCorrection' => ['Check the collection and its posting period.']]);
            }
            $method = $original?->method ?? $data['method'] ?? null;
            if ($original && $method === 'card' && empty($data['terminalConfirmed'])) {
                throw ValidationException::withMessages(['terminalConfirmed' => ['Confirm the refund on the card terminal.']]);
            }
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
                'branchNameAr' => $store->name_ar, 'branchTimezone' => StoreTime::timezone($store),
                'originalReference' => $original?->reference_number,
                'invoices' => $collect ? $this->accounts->collectionSources($customer, $amount) : [],
            ];
            $customer->update(['total_debt' => Money::decimal($balance)]);
            $opening = $source === 'opening';
            $entry = $customer->debtMovements()->make([
                'currency' => $original ? $original->currency : $store->currency,
                'store_id' => $store->id, 'created_by_user_id' => $user->id,
                'idempotency_key' => $key, 'request_hash' => $hash,
                'receipt_snapshot' => $receipt, 'reference_number' => $this->nextReference($store, $source),
                'source' => $source, 'method' => $method, 'type' => $collect ? 'payment' : 'charge',
                'effective_date' => $data['effectiveDate'] ?? $postedAt->setTimezone($receipt['branchTimezone'])->toDateString(),
                'due_at' => $opening ? CarbonImmutable::parse($data['effectiveDate'], StoreTime::timezone($store))
                    ->addDays((int) $customer->payment_terms_days)->endOfDay()->utc() : null,
                'cash_session_id' => $session?->id, 'reversal_of_id' => $movementId,
                'terminal_reference' => $method === 'card' ? ($data['terminalReference'] ?? null) : null,
                'amount' => Money::decimal($amount), 'balance_after' => Money::decimal($balance),
                'note' => $data['reason'] ?? $data['note'] ?? null,
            ]);
            // Use the same instant for the period guard, business date and signed reports.
            $entry->created_at = $postedAt;
            $entry->save();
            if ($session) {
                $this->ledger->record($session, $source, Money::decimal($collect ? $amount : -$amount),
                    'customer_debt_movement', $entry->id, $user, reasonNote: $entry->reference_number,
                    registerId: $claim ? $claim->register_id : $user->currentAccessToken()?->register_id,
                    currency: $correction ? $entry->currency : null);
            }
            if ($claim) {
                $claim->update(['active' => null, 'resolved_by_user_id' => $user->id, 'reversal_id' => $entry->id]);
            }
            BusinessAuditLog::create([
                'store_id' => $store->id, 'user_id' => $user->id, 'action' => 'customer_debt.'.($collect ? 'payment' : $source),
                'target_type' => 'customer', 'target_id' => $customer->id,
                'reconciled_ticket' => $opening || $correction ? null : TicketRecovery::key($kind, $operatorId, $key),
                'metadata' => ['amount' => $entry->amount, 'balanceAfter' => $entry->balance_after, 'method' => $method,
                    'subjectId' => $customer->id, 'result' => 'posted', 'documentId' => $entry->id, 'number' => $entry->reference_number,
                    'registerId' => $claim ? $claim->register_id : $user->currentAccessToken()?->register_id,
                    'returnClaimId' => $claim?->id, 'originalOperatorId' => $correction ? $original->created_by_user_id : $operatorId,
                    ...($correction ? [
                        'reason' => $entry->note, 'confirmedUnreceived' => true, 'actorRole' => $member->pivot->role,
                        'currency' => $entry->currency, 'balanceBefore' => Money::decimal($prior),
                    ] : []),
                    'movementId' => $entry->id, 'reversalOfId' => $movementId, 'cashSessionId' => $session?->id],
                'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
            ]);

            return [$entry->setRelation('customer', $customer), true];
        }, 3);

        return response()->json(['data' => PosPayload::debt($entry)], $created ? 201 : 200);
    }

    private function nextReference(Store $store, string $source): string
    {
        $sequence = CustomerPaymentSequence::firstOrCreate(['store_id' => $store->id], ['next_number' => 1]);
        $prefix = match ($source) {
            'opening' => 'OB-', 'collection_reversal' => 'CR-', 'collection_correction' => 'CC-', default => 'CP-',
        };
        $reference = $prefix.str_pad((string) $sequence->next_number, 6, '0', STR_PAD_LEFT);
        $sequence->increment('next_number');

        return $reference;
    }
}
