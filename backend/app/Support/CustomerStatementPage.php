<?php

namespace App\Support;

use App\Models\Customer;
use App\Models\Order;
use App\Models\Store;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\Request;
use Illuminate\Pagination\Cursor;
use Illuminate\Support\Collection;
use Illuminate\Validation\ValidationException;

final class CustomerStatementPage
{
    private const SIZE = 50;

    private function __construct(
        public readonly Collection $entries,
        public readonly ?string $nextCursor,
        private readonly string $section,
    ) {}

    public static function read(Store $store, Customer $customer, string $section, ?Request $continuation = null): self
    {
        $query = match ($section) {
            'movements' => $customer->debtMovements(),
            'storeCreditMovements' => $customer->storeCreditMovements(),
            'orders' => $customer->orders()->select(['id', 'store_id', 'customer_id', 'created_at', 'receipt_number', 'total']),
            default => abort(404),
        };
        $query->where('store_id', $store->id);
        $scope = "$store->id/$customer->id/$section";
        if ($continuation) {
            $after = PageCursor::read($continuation, 'scope', 'id');
            // Re-read the anchor inside this account. Never use a caller-supplied time or branch.
            $anchor = $after?->parameter('scope') === $scope
                ? (clone $query)->whereKey($after->parameter('id'))->first(['created_at'])
                : null;
            if (! $anchor) {
                throw ValidationException::withMessages(['cursor' => ['Invalid statement cursor.']]);
            }
            $time = $anchor->getRawOriginal('created_at');
            $query->where(fn (Builder $rows) => $rows->where('created_at', '<', $time)
                ->orWhere(fn (Builder $tie) => $tie->where('created_at', $time)->where('id', '<', $after->parameter('id'))));
        }

        $entries = $query->latest()->orderByDesc('id')->limit(self::SIZE + 1)->get();
        $next = null;
        if ($entries->count() > self::SIZE) {
            $entries->pop();
            $next = (new Cursor(['scope' => $scope, 'id' => $entries->last()->id]))->encode();
        }
        if ($section === 'movements') {
            $entries->each(fn ($entry) => $entry->setRelation('customer', $customer));
        }

        return new self($entries, $next, $section);
    }

    public function rows(): Collection
    {
        return $this->entries->map(match ($this->section) {
            'movements' => PosPayload::debt(...),
            'storeCreditMovements' => PosPayload::storeCredit(...),
            'orders' => static fn (Order $order) => [
                'id' => $order->id, 'storeId' => $order->store_id, 'customerId' => $order->customer_id,
                'receiptNumber' => $order->receipt_number,
                'createdAt' => $order->created_at->toISOString(), 'total' => $order->total,
            ],
        })->values();
    }
}
