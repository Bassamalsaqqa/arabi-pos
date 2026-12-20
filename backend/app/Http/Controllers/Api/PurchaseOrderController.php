<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Product;
use App\Models\PurchaseOrder;
use App\Models\Store;
use App\Models\SupplierBill;
use App\Support\Money;
use App\Support\StockService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PurchaseOrderController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.read'), 403);

        return response()->json(['data' => $store->purchaseOrders()->with(['items', 'receipts.items', 'returns.items'])->latest()->get()->map($this->payload(...))->values()]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $data = $this->validateDraft($request);
        $order = DB::transaction(function () use ($request, $store, $data) {
            $supplier = $store->suppliers()->whereKey($data['supplierId'])->firstOrFail();
            $last = $store->purchaseOrders()->lockForUpdate()->max('order_number');
            $sequence = $last ? ((int) substr($last, 3)) + 1 : 1;
            $order = $store->purchaseOrders()->create([
                'supplier_id' => $supplier->id, 'created_by_user_id' => $request->user()->id,
                'order_number' => 'PO-'.str_pad((string) $sequence, 6, '0', STR_PAD_LEFT),
                'supplier_name' => $supplier->name, 'status' => 'draft',
                'expected_date' => $data['expectedDate'] ?? null, 'note' => $data['note'] ?? null,
            ]);
            $this->replaceItems($store, $order, $data['items']);
            $this->audit($request, $store, 'purchase_order.created', $order->id);

            return $order->fresh(['items', 'receipts.items', 'returns.items']);
        }, 3);

        return response()->json(['data' => $this->payload($order)], 201);
    }

    public function update(Request $request, Store $store, string $orderId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $data = $this->validateDraft($request);
        $order = DB::transaction(function () use ($request, $store, $orderId, $data) {
            $order = $store->purchaseOrders()->whereKey($orderId)->lockForUpdate()->firstOrFail();
            abort_unless($order->status === 'draft', 409, 'Only draft purchase orders can be edited.');
            $supplier = $store->suppliers()->whereKey($data['supplierId'])->firstOrFail();
            $order->update(['supplier_id' => $supplier->id, 'supplier_name' => $supplier->name, 'expected_date' => $data['expectedDate'] ?? null, 'note' => $data['note'] ?? null]);
            $order->items()->delete();
            $this->replaceItems($store, $order, $data['items']);
            $this->audit($request, $store, 'purchase_order.updated', $order->id);

            return $order->fresh(['items', 'receipts.items', 'returns.items']);
        }, 3);

        return response()->json(['data' => $this->payload($order)]);
    }

    public function send(Request $request, Store $store, string $orderId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $order = DB::transaction(function () use ($request, $store, $orderId) {
            $order = $store->purchaseOrders()->whereKey($orderId)->lockForUpdate()->firstOrFail();
            abort_unless($order->status === 'draft', 409, 'Only a draft purchase order can be sent.');
            $order->update(['status' => 'sent', 'sent_at' => now()]);
            $this->audit($request, $store, 'purchase_order.sent', $order->id);

            return $order->fresh(['items', 'receipts.items', 'returns.items']);
        });

        return response()->json(['data' => $this->payload($order)]);
    }

    public function cancel(Request $request, Store $store, string $orderId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $order = DB::transaction(function () use ($request, $store, $orderId) {
            $order = $store->purchaseOrders()->whereKey($orderId)->lockForUpdate()->firstOrFail();
            abort_unless(in_array($order->status, ['draft', 'sent', 'partial'], true), 409, 'Purchase order cannot be cancelled.');
            abort_if($order->receipts()->exists(), 409, 'A purchase order with receipt history cannot be cancelled.');
            $order->update(['status' => 'cancelled', 'cancelled_at' => now()]);
            $this->audit($request, $store, 'purchase_order.cancelled', $order->id);

            return $order->fresh(['items', 'receipts.items', 'returns.items']);
        });

        return response()->json(['data' => $this->payload($order)]);
    }

    public function receive(Request $request, Store $store, string $orderId, StockService $stock): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $key = $this->idempotencyKey($request);
        $data = $request->validate([
            'items' => ['required', 'array', 'min:1'], 'items.*.itemId' => ['required', 'string'],
            'items.*.acceptedQuantity' => ['required', 'numeric', Money::QUANTITY, 'min:0'], 'items.*.damagedQuantity' => ['required', 'numeric', Money::QUANTITY, 'min:0'],
            'items.*.rejectedQuantity' => ['required', 'numeric', Money::QUANTITY, 'min:0'], 'items.*.backorderedQuantity' => ['required', 'numeric', Money::QUANTITY, 'min:0'],
            'items.*.unitCost' => ['required', 'numeric', Money::AMOUNT, 'min:0'], 'supplierInvoiceNumber' => ['nullable', 'string', 'max:120'],
            'createBill' => ['boolean'], 'billDueDate' => ['nullable', 'date_format:Y-m-d'], 'note' => ['nullable', 'string', 'max:2000'],
        ]);
        $hash = hash('sha256', json_encode($data, JSON_THROW_ON_ERROR));

        [$order, $created] = DB::transaction(function () use ($request, $store, $orderId, $stock, $key, $data, $hash) {
            $order = $store->purchaseOrders()->with('items')->whereKey($orderId)->lockForUpdate()->firstOrFail();
            $existing = $order->receipts()->where('idempotency_key', $key)->first();
            if ($existing) {
                if (! hash_equals($existing->request_hash, $hash)) {
                    throw ValidationException::withMessages(['idempotencyKey' => ['This key was used for a different receipt.']]);
                }

                return [$order->fresh(['items', 'receipts.items', 'returns.items']), false];
            }
            abort_unless(in_array($order->status, ['sent', 'partial'], true), 409, 'Purchase order is not open for receiving.');
            $receipt = $order->receipts()->create([
                'store_id' => $store->id, 'received_by_user_id' => $request->user()->id,
                'idempotency_key' => $key, 'request_hash' => $hash,
                'supplier_invoice_number' => $data['supplierInvoiceNumber'] ?? null,
                'note' => $data['note'] ?? null, 'received_at' => now(),
            ]);
            $receiptTotal = 0.0;
            foreach ($data['items'] as $input) {
                $item = $order->items()->whereKey($input['itemId'])->lockForUpdate()->firstOrFail();
                $accepted = round((float) $input['acceptedQuantity'], 3);
                $damaged = round((float) $input['damagedQuantity'], 3);
                $rejected = round((float) $input['rejectedQuantity'], 3);
                $backordered = round((float) $input['backorderedQuantity'], 3);
                $cost = round((float) $input['unitCost'], 2);
                $remaining = round($item->ordered_quantity - $item->accepted_quantity - $item->damaged_quantity - $item->rejected_quantity, 3);
                if (($accepted + $damaged + $rejected + $backordered) <= 0 || ($accepted + $damaged + $rejected + $backordered) > $remaining) {
                    throw ValidationException::withMessages(['items' => ['Receipt dispositions must be positive and cannot exceed the outstanding quantity.']]);
                }
                $receipt->items()->create([
                    'purchase_order_item_id' => $item->id, 'product_id' => $item->product_id,
                    'accepted_quantity' => $accepted, 'damaged_quantity' => $damaged,
                    'rejected_quantity' => $rejected, 'backordered_quantity' => $backordered, 'unit_cost' => $cost,
                ]);
                $item->update([
                    'accepted_quantity' => round($item->accepted_quantity + $accepted, 3),
                    'damaged_quantity' => round($item->damaged_quantity + $damaged, 3),
                    'rejected_quantity' => round($item->rejected_quantity + $rejected, 3),
                ]);
                if ($accepted > 0) {
                    $product = Product::query()->where('store_id', $store->id)->whereKey($item->product_id)->firstOrFail();
                    $product->update(['cost' => $cost]);
                    $stock->adjust($product, $accepted, 'purchase_receipt', $order->order_number, $request->user(), 'purchase_receipt', $receipt->id);
                    $receiptTotal += $accepted * $cost;
                }
            }
            $complete = ! $order->items()->get()->contains(fn ($item) => ($item->accepted_quantity + $item->damaged_quantity + $item->rejected_quantity) < $item->ordered_quantity);
            $order->update(['status' => $complete ? 'received' : 'partial', 'received_at' => $complete ? now() : null]);
            if (($data['createBill'] ?? false) === true) {
                if (empty($data['supplierInvoiceNumber'])) {
                    throw ValidationException::withMessages(['supplierInvoiceNumber' => ['An invoice number is required when creating a bill.']]);
                }
                if ($store->supplierBills()->where('supplier_id', $order->supplier_id)->where('invoice_number', $data['supplierInvoiceNumber'])->exists()) {
                    throw ValidationException::withMessages(['supplierInvoiceNumber' => ['This supplier invoice already exists.']]);
                }
                $amount = round($receiptTotal, 2);
                if ($amount <= 0) {
                    throw ValidationException::withMessages(['createBill' => ['A bill requires at least one accepted item.']]);
                }
                SupplierBill::create([
                    'store_id' => $store->id, 'supplier_id' => $order->supplier_id, 'purchase_order_id' => $order->id,
                    'purchase_receipt_id' => $receipt->id, 'supplier_name' => $order->supplier_name,
                    'invoice_number' => $data['supplierInvoiceNumber'], 'total_amount' => $amount,
                    'paid_amount' => 0, 'remaining_amount' => $amount, 'due_date' => $data['billDueDate'] ?? null,
                    'status' => 'unpaid', 'note' => 'Created from '.$order->order_number,
                ]);
            }
            $this->audit($request, $store, 'purchase_order.received', $order->id, ['receiptId' => $receipt->id]);

            return [$order->fresh(['items', 'receipts.items', 'returns.items']), true];
        }, 3);

        return response()->json(['data' => $this->payload($order)], $created ? 201 : 200);
    }

    public function createReturn(Request $request, Store $store, string $orderId, StockService $stock): JsonResponse
    {
        abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
        $key = $this->idempotencyKey($request);
        $data = $request->validate([
            'reason' => ['required', 'string', 'max:300'], 'items' => ['required', 'array', 'min:1'],
            'items.*.itemId' => ['required', 'string'], 'items.*.quantity' => ['required', 'numeric', Money::QUANTITY, 'gt:0'],
        ]);
        $hash = hash('sha256', json_encode($data, JSON_THROW_ON_ERROR));
        [$order, $created] = DB::transaction(function () use ($request, $store, $orderId, $stock, $key, $data, $hash) {
            $order = $store->purchaseOrders()->with('items')->whereKey($orderId)->lockForUpdate()->firstOrFail();
            $existing = $order->returns()->where('idempotency_key', $key)->first();
            if ($existing) {
                if (! hash_equals($existing->request_hash, $hash)) {
                    throw ValidationException::withMessages(['idempotencyKey' => ['This key was used for a different supplier return.']]);
                }

                return [$order->fresh(['items', 'receipts.items', 'returns.items']), false];
            }
            abort_unless(in_array($order->status, ['partial', 'received'], true), 409, 'Only received stock can be returned.');
            $return = $order->returns()->create([
                'store_id' => $store->id, 'created_by_user_id' => $request->user()->id,
                'idempotency_key' => $key, 'request_hash' => $hash, 'status' => 'completed',
                'reason' => $data['reason'], 'returned_at' => now(),
            ]);
            foreach ($data['items'] as $input) {
                $item = $order->items()->whereKey($input['itemId'])->lockForUpdate()->firstOrFail();
                $quantity = round((float) $input['quantity'], 3);
                if ($quantity > ($item->accepted_quantity - $item->returned_quantity)) {
                    throw ValidationException::withMessages(['items' => ['Return quantity exceeds the net accepted quantity.']]);
                }
                $cost = (float) DB::table('purchase_receipt_items')
                    ->where('purchase_order_item_id', $item->id)->where('accepted_quantity', '>', 0)
                    ->latest('created_at')->value('unit_cost');
                $cost = round($cost ?: (float) $item->estimated_unit_cost, 2);
                $return->items()->create(['purchase_order_item_id' => $item->id, 'product_id' => $item->product_id, 'quantity' => $quantity, 'unit_cost' => $cost]);
                $item->update(['returned_quantity' => round($item->returned_quantity + $quantity, 3)]);
                $product = Product::query()->where('store_id', $store->id)->whereKey($item->product_id)->firstOrFail();
                $stock->adjust($product, -$quantity, 'supplier_return', $data['reason'], $request->user(), 'supplier_return', $return->id);
            }
            $this->audit($request, $store, 'supplier_return.completed', $return->id, ['purchaseOrderId' => $order->id]);

            return [$order->fresh(['items', 'receipts.items', 'returns.items']), true];
        }, 3);

        return response()->json(['data' => $this->payload($order)], $created ? 201 : 200);
    }

    private function validateDraft(Request $request): array
    {
        return $request->validate([
            'supplierId' => ['required', 'string'], 'expectedDate' => ['nullable', 'date_format:Y-m-d'],
            'note' => ['nullable', 'string', 'max:2000'], 'items' => ['required', 'array', 'min:1'],
            'items.*.productId' => ['required', 'string'], 'items.*.quantity' => ['required', 'numeric', Money::QUANTITY, 'gt:0'],
            'items.*.unitCost' => ['required', 'numeric', Money::AMOUNT, 'min:0'],
        ]);
    }

    private function replaceItems(Store $store, PurchaseOrder $order, array $inputs): void
    {
        $seen = [];
        $total = 0.0;
        foreach ($inputs as $input) {
            if (in_array($input['productId'], $seen, true)) {
                throw ValidationException::withMessages(['items' => ['Each product may appear only once.']]);
            }
            $seen[] = $input['productId'];
            $product = $store->products()->whereKey($input['productId'])->where('active', true)->firstOrFail();
            $quantity = round((float) $input['quantity'], 3);
            $cost = round((float) $input['unitCost'], 2);
            $order->items()->create([
                'product_id' => $product->id, 'product_name' => $product->name, 'sku' => $product->sku,
                'unit' => $product->unit, 'ordered_quantity' => $quantity, 'estimated_unit_cost' => $cost,
            ]);
            $total += $quantity * $cost;
        }
        $order->update(['estimated_total' => round($total, 2)]);
    }

    private function idempotencyKey(Request $request): string
    {
        $key = trim((string) $request->header('Idempotency-Key'));
        if ($key === '' || strlen($key) > 100) {
            throw ValidationException::withMessages(['idempotencyKey' => ['A valid Idempotency-Key header is required.']]);
        }

        return $key;
    }

    private function payload(PurchaseOrder $order): array
    {
        $order->loadMissing(['items', 'receipts.items', 'returns.items']);

        return [
            'id' => $order->id, 'storeId' => $order->store_id, 'orderNumber' => $order->order_number,
            'supplierId' => $order->supplier_id, 'supplierName' => $order->supplier_name, 'status' => $order->status,
            'expectedDate' => $order->expected_date?->format('Y-m-d'), 'estimatedTotal' => $order->estimated_total,
            'note' => $order->note, 'createdAt' => $order->created_at->toISOString(),
            'sentAt' => $order->sent_at?->toISOString(), 'receivedAt' => $order->received_at?->toISOString(),
            'items' => $order->items->map(fn ($item) => [
                'id' => $item->id, 'productId' => $item->product_id, 'productName' => $item->product_name,
                'sku' => $item->sku, 'unit' => $item->unit, 'orderedQuantity' => $item->ordered_quantity,
                'acceptedQuantity' => $item->accepted_quantity, 'damagedQuantity' => $item->damaged_quantity,
                'rejectedQuantity' => $item->rejected_quantity, 'returnedQuantity' => $item->returned_quantity,
                'estimatedUnitCost' => $item->estimated_unit_cost,
            ])->values(),
            'receipts' => $order->receipts->map(fn ($receipt) => [
                'id' => $receipt->id, 'receivedAt' => $receipt->received_at->toISOString(),
                'supplierInvoiceNumber' => $receipt->supplier_invoice_number, 'note' => $receipt->note,
                'items' => $receipt->items->map(fn ($item) => [
                    'itemId' => $item->purchase_order_item_id, 'acceptedQuantity' => $item->accepted_quantity,
                    'damagedQuantity' => $item->damaged_quantity, 'rejectedQuantity' => $item->rejected_quantity,
                    'backorderedQuantity' => $item->backordered_quantity, 'unitCost' => $item->unit_cost,
                ])->values(),
            ])->values(),
            'returns' => $order->returns->map(fn ($return) => [
                'id' => $return->id, 'status' => $return->status, 'reason' => $return->reason,
                'returnedAt' => $return->returned_at->toISOString(),
                'items' => $return->items->map(fn ($item) => ['itemId' => $item->purchase_order_item_id, 'quantity' => $item->quantity, 'unitCost' => $item->unit_cost])->values(),
            ])->values(),
        ];
    }

    private function audit(Request $request, Store $store, string $action, string $targetId, array $metadata = []): void
    {
        BusinessAuditLog::create([
            'store_id' => $store->id, 'user_id' => $request->user()->id, 'action' => $action,
            'target_type' => 'purchase_order', 'target_id' => $targetId, 'metadata' => $metadata,
            'ip_address' => $request->ip(), 'user_agent' => $request->userAgent(),
        ]);
    }
}
