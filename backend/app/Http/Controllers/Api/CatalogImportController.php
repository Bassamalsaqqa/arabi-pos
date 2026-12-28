<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BusinessAuditLog;
use App\Models\Store;
use App\Support\CatalogImportPreview;
use App\Support\CatalogPayload;
use App\Support\Money;
use App\Support\Posting;
use App\Support\StockQuantity;
use App\Support\StockService;
use App\Support\TicketInput;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

final class CatalogImportController extends Controller
{
    public function __construct(private CatalogImportPreview $preview, private StockService $stock) {}

    public function preview(Request $request, Store $store): JsonResponse
    {
        [$rows,$policy,$hash] = $this->batch($request);
        if ($request->hasHeader('Idempotency-Key')) {
            $prior = $this->saved($store, TicketInput::key($request), $hash);
            if ($prior) {
                return response()->json(['data' => ['rows' => [], 'applied' => true, 'summary' => $prior['summary']]]);
            }
        }

        return response()->json(['data' => $this->preview->inspect($store, $rows, $policy)]);
    }

    public function apply(Request $request, Store $store): JsonResponse
    {
        [$rows,$policy,$hash] = $this->batch($request);
        $key = TicketInput::key($request);
        $value = $request->validate(['previewId' => ['required', 'string', 'size:64']])['previewId'];

        try {
            $saved = DB::transaction(function () use ($request, $store, $rows, $policy, $key, $hash, $value): array {
                Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
                $prior = $this->saved($store, $key, $hash);
                if ($prior) {
                    return $prior;
                }
                $preview = $this->preview->inspect($store, $rows, $policy);
                if (! hash_equals($preview['previewId'], $value)) {
                    throw ValidationException::withMessages(['previewId' => ['The catalog changed. Preview these rows again.']]);
                }
                if ($preview['summary']['invalid']) {
                    throw ValidationException::withMessages(['rows' => ['Correct all invalid rows before applying.']]);
                }
                $batchId = (string) Str::ulid();
                $ids = [];
                $existing = $store->products()->whereKey(array_values(array_filter(array_column($preview['rows'], 'productId'))))
                    ->orderBy('id')->lockForUpdate()->get()->keyBy('id');
                foreach ($preview['rows'] as $row) {
                    $data = $row['data'];
                    $opening = $data['openingQty'] ?? 0;
                    $basis = $data['costBasis'] ?? null;
                    unset($data['openingQty'], $data['costBasis']);
                    $attributes = CatalogPayload::attributes($data);
                    if ($row['productId']) {
                        $product = $existing->get($row['productId']);
                        $product->update($attributes);
                    } else {
                        $product = $store->products()->make($attributes);
                        if ($basis) {
                            $product->cost_basis_cents = Money::cents($basis['amount']);
                            $product->cost_basis_units = StockQuantity::units($basis['quantity']);
                        }
                        $product->save();
                        if ($opening > 0) {
                            abort_unless($request->user()->tokenCan('inventory.adjust'), 403);
                            $this->stock->adjust($product, $opening, 'correction', null, $request->user(), 'catalog_import', $batchId);
                        }
                    }
                    $ids[] = $product->id;
                }
                $saved = ['productIds' => $ids, 'summary' => $preview['summary']];
                DB::table('catalog_import_batches')->insert([
                    'id' => $batchId, 'store_id' => $store->id, 'created_by_user_id' => $request->user()->id,
                    'idempotency_key' => $key, 'request_hash' => $hash, 'result' => json_encode($saved, JSON_THROW_ON_ERROR),
                    'created_at' => now(),
                ]);
                BusinessAuditLog::create([
                    'store_id' => $store->id, 'user_id' => $request->user()->id,
                    'action' => 'catalog.products_imported', 'target_type' => 'catalog_import', 'target_id' => $batchId,
                    'metadata' => $preview['summary'],
                ]);

                return $saved;
            }, 3);
        } catch (UniqueConstraintViolationException) {
            throw ValidationException::withMessages(['rows' => ['Correct duplicate product codes.']]);
        }

        $products = $store->products()->whereKey($saved['productIds'])->with('modifierGroups:id')->get()->keyBy('id');

        return response()->json(['data' => [
            'products' => collect($saved['productIds'])->map(fn ($id) => CatalogPayload::product($products[$id])),
            'summary' => $saved['summary'],
        ]]);
    }

    private function batch(Request $request): array
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $data = $request->validate([
            'rows' => ['required', 'array', 'list', 'min:1', 'max:1000'], 'rows.*' => ['array'],
            'policy' => ['sometimes', 'in:create,update'],
        ]);
        $data['policy'] ??= 'create';

        return [$data['rows'], $data['policy'], Posting::hash($request, 'catalog.import', $data)];
    }

    private function saved(Store $store, string $key, string $hash): ?array
    {
        $batch = DB::table('catalog_import_batches')->where('store_id', $store->id)->where('idempotency_key', $key)->first();
        if (! $batch) {
            return null;
        }
        Posting::assertRetry($batch->request_hash, $hash);

        return json_decode($batch->result, true, flags: JSON_THROW_ON_ERROR);
    }
}
