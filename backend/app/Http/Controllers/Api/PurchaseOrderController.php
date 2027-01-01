<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\PurchaseOrder;
use App\Models\Store;
use App\Support\BranchAction;
use App\Support\Money;
use App\Support\Posting;
use App\Support\ProductCode;
use App\Support\PurchaseAmounts;
use App\Support\PurchaseBills;
use App\Support\PurchasePayload;
use App\Support\PurchaseReceiving;
use App\Support\StockQuantity;
use App\Support\SupplierReturns;
use App\Support\TicketInput;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PurchaseOrderController extends Controller
{
    public function __construct(private PurchaseReceiving $receiving, private SupplierReturns $returns) {}

    public function index(Request $request, Store $store): JsonResponse
    {
        $this->authorizePurchases($request);
        $query = $store->purchaseOrders()->latest()->orderByDesc('id');
        if (! $request->boolean('summary')) {
            $orders = DB::transaction(fn () => $query->with(PurchasePayload::RELATIONS)->get());

            return response()->json(['data' => $orders->map(PurchasePayload::detail(...))->values()]);
        }
        $page = $query->cursorPaginate(25);

        return response()->json(['data' => [
            'rows' => $page->getCollection()->map(PurchasePayload::summary(...))->values(),
            'nextCursor' => $page->nextCursor()?->encode(),
        ]]);
    }

    public function show(Request $request, Store $store, string $orderId): JsonResponse
    {
        $this->authorizePurchases($request);

        return DB::transaction(fn () => $this->detail($store, $orderId));
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        return $this->saveDraft($request, $store);
    }

    public function update(Request $request, Store $store, string $orderId): JsonResponse
    {
        return $this->saveDraft($request, $store, $orderId);
    }

    private function saveDraft(Request $request, Store $store, ?string $orderId = null): JsonResponse
    {
        $this->authorizePurchases($request);
        $data = $request->validate([
            'supplierId' => ['required', 'string'], 'expectedDate' => ['nullable', 'date_format:Y-m-d'],
            'expectedRevision' => ['sometimes', 'integer', 'min:1'],
            'note' => ['nullable', 'string', 'max:2000'], 'items' => ['required', 'array', 'min:1', 'max:200'],
            'items.*.productId' => ['required', 'ulid', 'distinct'], 'items.*.quantity' => ['required', 'numeric', Money::QUANTITY, 'gt:0'],
            'items.*.unitCost' => ['required', 'numeric', Money::AMOUNT],
            'items.*.expectedSaleUnit' => ['sometimes', 'string', 'in:piece,box,kg,liter'],
            'items.*.supplierCostEntered' => ['sometimes', 'boolean'],
            'items.*.scannedCodes' => ['sometimes', 'array', 'min:1', 'max:2'],
            'items.*.scannedCodes.*' => ['required', 'string', 'max:80'],
        ]);
        $action = $orderId ? 'purchase_order.updated' : 'purchase_order.created';
        $log = BranchAction::record($request, $store, $action, 'purchase_order', function () use ($request, $store, $orderId, $data) {
            $supplier = $store->suppliers()->whereKey($data['supplierId'])->firstOrFail();
            $values = ['supplier_id' => $supplier->id, 'supplier_name' => $supplier->name, 'expected_date' => $data['expectedDate'] ?? null, 'note' => $data['note'] ?? null];
            if ($orderId) {
                $order = $store->purchaseOrders()->whereKey($orderId)->lockForUpdate()->firstOrFail();
                $this->checkRevision($order, $data);
                abort_unless($order->status === 'draft', 409, 'Only drafts can be edited.');
                $order->update($values + ['revision' => $order->revision + 1]);
                $order->items()->delete();
            } else {
                $last = $store->purchaseOrders()->orderByRaw('length(order_number) desc')->orderByDesc('order_number')->value('order_number');
                $number = $last ? (int) substr($last, 3) + 1 : 1;
                $order = $store->purchaseOrders()->create($values + [
                    'created_by_user_id' => $request->user()->id, 'status' => 'draft', 'order_number' => 'PO-'.str_pad((string) $number, 6, '0', STR_PAD_LEFT),
                ]);
            }
            $products = $this->products($store, array_column($data['items'], 'productId'));
            ProductCode::verifyScans($store, $data['items']);
            $total = 0;
            foreach ($data['items'] as $index => $input) {
                $product = $products->get($input['productId']);
                if (isset($input['expectedSaleUnit']) && $input['expectedSaleUnit'] !== $product->unit) {
                    throw ValidationException::withMessages(["items.$index.expectedSaleUnit" => ['Review the current sale unit.']]);
                }
                $quantity = StockQuantity::units($input['quantity']);
                StockQuantity::check("items.$index.quantity", $product->unit, $quantity);
                $price = Money::cents($input['unitCost']);
                PurchaseAmounts::checkDraftCost($product, $price, ($input['supplierCostEntered'] ?? false) === true);
                $total = PurchaseAmounts::bounded($total + PurchaseAmounts::gross($price, $quantity));
                $order->items()->create([
                    'product_id' => $product->id, 'product_name' => $product->name, 'product_name_ar' => $product->name_ar,
                    'sku' => $product->sku, 'barcode' => $product->barcode, 'unit' => $product->unit, 'ordered_quantity' => $quantity / 1000, 'estimated_unit_cost' => Money::decimal($price),
                ]);
            }
            $order->update(['estimated_total' => Money::decimal($total)]);

            return [$order->id, ['supplierId' => $supplier->id, 'estimatedTotal' => $order->estimated_total]];
        });

        return $this->detail($store, $log->target_id, ! $orderId && $log->wasRecentlyCreated);
    }

    public function send(Request $request, Store $store, string $orderId): JsonResponse
    {
        return $this->transition($request, $store, $orderId, 'sent', ['draft']);
    }

    public function cancel(Request $request, Store $store, string $orderId): JsonResponse
    {
        return $this->transition($request, $store, $orderId, 'cancelled', ['draft', 'sent']);
    }

    public function close(Request $request, Store $store, string $orderId): JsonResponse
    {
        return $this->transition($request, $store, $orderId, 'closed', ['partial']);
    }

    private function transition(Request $request, Store $store, string $orderId, string $next, array $allowed): JsonResponse
    {
        $this->authorizePurchases($request);
        $data = $request->validate([
            'expectedRevision' => ['sometimes', 'integer', 'min:1'], 'reason' => [$next === 'closed' ? 'required' : 'nullable', 'string', 'max:300'],
            'reviewedItemIds' => ['sometimes', 'array', 'max:200'], 'reviewedItemIds.*' => ['ulid', 'distinct'],
        ]);
        DB::transaction(function () use ($request, $store, $orderId, $next, $allowed, $data) {
            if ($next === 'sent') {
                Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            }
            $order = $store->purchaseOrders()->whereKey($orderId)->lockForUpdate()->firstOrFail();
            if ($order->status === $next && ($order->close_reason ?? null) === ($data['reason'] ?? null)) {
                return;
            }
            $this->checkRevision($order, $data);
            abort_unless(in_array($order->status, $allowed, true), 409, 'Review the current order status.');
            if ($next === 'sent') {
                // Draft edits replace line IDs, so an older review cannot authorize a revised quote.
                $products = $this->products($store, $order->items->pluck('product_id')->all());
                foreach ($order->items as $item) {
                    $product = $products->get($item->product_id);
                    PurchaseAmounts::checkDraftCost($product, Money::cents($item->estimated_unit_cost), in_array($item->id, $data['reviewedItemIds'] ?? [], true));
                }
            }
            if ($next === 'cancelled') {
                abort_if($order->receipts()->exists(), 409, 'Received stock must be preserved.');
            }
            $change = match ($next) {
                'sent' => ['sent_at' => now()],
                'cancelled' => ['cancelled_at' => now(), 'close_reason' => $data['reason'] ?? null],
                'closed' => ['close_reason' => $data['reason']],
            };
            $order->update(['status' => $next, 'revision' => $order->revision + 1] + $change);
            $this->audit($request, $store, 'purchase_order.'.$next, $order, ['reason' => $order->close_reason]);
        }, 3);

        return $this->detail($store, $orderId);
    }

    public function receive(Request $request, Store $store, string $orderId): JsonResponse
    {
        $this->authorizePurchases($request);
        $quantity = ['required', 'numeric', Money::QUANTITY];
        $data = $request->validate([
            'items' => ['required', 'array', 'min:1', 'max:200'], 'items.*.itemId' => ['required', 'string', 'distinct'],
            'items.*.acceptedQuantity' => $quantity, 'items.*.damagedQuantity' => $quantity,
            'items.*.rejectedQuantity' => $quantity, 'items.*.backorderedQuantity' => $quantity,
            'items.*.unitCost' => ['required', 'numeric', Money::AMOUNT], 'supplierInvoiceNumber' => ['nullable', 'string', 'max:120'],
            'items.*.supplierCostEntered' => ['sometimes', 'boolean'],
            'items.*.scannedCodes' => ['sometimes', 'array', 'min:1', 'max:2'],
            'items.*.scannedCodes.*' => ['required', 'string', 'max:80'],
            'directDelivery' => ['sometimes', 'boolean'],
            'createBill' => ['boolean'], 'billDueDate' => ['nullable', 'date_format:Y-m-d'], 'note' => ['nullable', 'string', 'max:2000'],
            'discountAmount' => ['sometimes', 'numeric', Money::AMOUNT], 'billTotal' => ['sometimes', 'numeric', Money::AMOUNT],
            'expectedRevision' => ['required_if:directDelivery,true', 'integer', 'min:1'],
        ]);

        return $this->post($request, $store, $orderId, $data, false);
    }

    public function bill(Request $request, Store $store, string $orderId, string $receiptId): JsonResponse
    {
        $this->authorizePurchases($request);
        $data = $request->validate([
            'expectedRevision' => ['required', 'integer', 'min:1'], 'billId' => ['sometimes', 'ulid'],
            'invoiceNumber' => ['required', 'string', 'max:120'], 'amount' => ['required', 'numeric', Money::AMOUNT, 'gt:0'],
            'billDueDate' => ['nullable', 'date_format:Y-m-d'],
        ]);
        $log = BranchAction::record($request, $store, 'purchase_order.billed', 'purchase_order', function () use ($store, $orderId, $receiptId, $data) {
            $order = $store->purchaseOrders()->whereKey($orderId)->lockForUpdate()->firstOrFail();
            $this->checkRevision($order, $data);
            $bill = PurchaseBills::attach($store, $order, $receiptId, $data);
            $order->increment('revision');

            return [$orderId, ['receiptId' => $receiptId, 'billId' => $bill->id, 'linked' => isset($data['billId'])]];
        });

        return $this->detail($store, $orderId, $log->wasRecentlyCreated);
    }

    public function createReturn(Request $request, Store $store, string $orderId): JsonResponse
    {
        $this->authorizePurchases($request);
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:300'], 'items' => ['required', 'array', 'min:1', 'max:200'],
            'items.*.itemId' => ['required', 'string', 'distinct'], 'items.*.quantity' => ['required', 'numeric', Money::QUANTITY, 'gt:0'],
            'expectedRemainingAmount' => ['sometimes', 'required', 'numeric', Money::AMOUNT],
            'items.*.receiptItemId' => ['sometimes', 'nullable', 'string'], 'expectedAmount' => ['sometimes', 'numeric', Money::AMOUNT],
            'expectedRevision' => ['sometimes', 'integer', 'min:1'],
        ]);

        return $this->post($request, $store, $orderId, $data, true);
    }

    private function post(Request $request, Store $store, string $orderId, array $data, bool $isReturn): JsonResponse
    {
        $key = TicketInput::key($request);
        $action = $isReturn ? 'supplier_return.completed' : 'purchase_order.received';
        $hash = Posting::hash($request, $action.'/'.$orderId, $data);
        [$created, $postingId] = DB::transaction(function () use ($request, $store, $orderId, $isReturn, $data, $key, $action, $hash) {
            $locked = Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $order = $locked->purchaseOrders()->whereKey($orderId)->lockForUpdate()->firstOrFail();
            $relation = $isReturn ? $order->returns() : $order->receipts();
            if ($prior = $relation->where('idempotency_key', $key)->first()) {
                $actor = $isReturn ? $prior->created_by_user_id : $prior->received_by_user_id;
                Posting::assertRetry($prior->request_hash, $hash, $actor === $request->user()->id ? $data : null);

                return [false, $prior->id];
            }
            $this->checkRevision($order, $data, afterReplayLookup: true);
            $affected = $order->items->whereInStrict('id', array_column($data['items'], 'itemId'));
            if ($affected->count() !== count($data['items'])) {
                throw ValidationException::withMessages(['items' => ['Choose distinct lines from the current order.']]);
            }
            $products = $this->products($locked, $affected->pluck('product_id')->all());
            foreach ($affected as $item) {
                $product = $products->get($item->product_id);
                if ($product->unit !== $item->unit) {
                    throw ValidationException::withMessages(['items' => ['The product unit has changed.']]);
                }
                if (($data['directDelivery'] ?? false) && ($item->barcode !== $product->barcode || $item->sku !== $product->sku)) {
                    throw ValidationException::withMessages(['items' => ['Review the updated identifiers before accepting this delivery.']]);
                }
                $item->setRelation('product', $product);
            }
            if ($isReturn) {
                $return = $this->returns->post($locked, $order, $request->user(), $data, $key, $hash);
                $meta = ['returnId' => $return->id, 'creditId' => $return->credit?->id, 'reason' => $return->reason];
            } else {
                $byLine = $affected->keyBy('id');
                ProductCode::verifyScans($locked, array_map(static fn ($row) => [
                    'productId' => $byLine->get($row['itemId'])->product_id, 'scannedCodes' => $row['scannedCodes'] ?? [],
                ], $data['items']), 'items');
                $receipt = $this->receiving->receive($locked, $order, $request->user(), $data, $key, $hash);
                $meta = ['receiptId' => $receipt->id, 'billId' => $receipt->bill?->id];
                if ($data['directDelivery'] ?? false) {
                    $meta['directDelivery'] = true;
                }
            }
            $this->audit($request, $locked, $action, $order, $meta);

            return [true, $isReturn ? $return->id : $receipt->id];
        }, 3);

        // Only acknowledge this caller's validated POST. Equal quantities in history
        // cannot identify which delivery or return was committed.
        return $this->detail($store, $orderId, $created, [
            'key' => $key, ($isReturn ? 'returnId' : 'receiptId') => $postingId,
        ]);
    }

    private function products(Store $store, array $ids)
    {
        $products = $store->products()->whereKey($ids)->where('active', true)->where('track_stock', true)->orderBy('id')->lockForUpdate()->get()->keyBy('id');
        if ($products->count() !== count($ids)) {
            throw ValidationException::withMessages(['items' => ['Choose active products with stock tracking.']]);
        }

        return $products;
    }

    private function checkRevision(PurchaseOrder $order, array $data, bool $afterReplayLookup = false): void
    {
        if (! isset($data['expectedRevision']) || (int) $data['expectedRevision'] === $order->revision) {
            return;
        }
        $message = 'The purchase has changed. Review it before continuing.';
        if ($afterReplayLookup) {
            throw ValidationException::withMessages(['expectedRevision' => [$message]])->status(409);
        }
        abort(409, $message);
    }

    private function detail(Store $store, string $orderId, bool $created = false, ?array $posting = null): JsonResponse
    {
        $data = PurchasePayload::detail($store->purchaseOrders()->whereKey($orderId)->firstOrFail());
        if ($posting !== null) {
            $data['posting'] = $posting;
        }

        return response()->json(['data' => $data], $created ? 201 : 200);
    }

    private function authorizePurchases(Request $request): void
    {
        abort_unless($request->user()->tokenCan('inventory.adjust') && $request->user()->tokenCan('bills.pay'), 403);
    }

    private function audit(Request $request, Store $store, string $action, PurchaseOrder $order, array $metadata): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $request->user()->id, 'action' => $action,
            'target_type' => 'purchase_order', 'target_id' => $order->id, 'metadata' => $metadata,
        ]);
    }
}
