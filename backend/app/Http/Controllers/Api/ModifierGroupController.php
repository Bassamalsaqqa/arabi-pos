<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ModifierGroup;
use App\Models\Store;
use App\Support\CatalogPayload;
use App\Support\Money;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class ModifierGroupController extends Controller
{
    public function index(Request $request, Store $store): JsonResponse
    {
        $query = $store->modifierGroups()->with('options')->orderBy('name');
        if ($ids = $request->query('ids')) {
            $query->whereKey(array_filter(explode(',', $ids)));
        }

        return response()->json(['data' => $query->get()->map(CatalogPayload::modifierGroup(...))->values()]);
    }

    public function store(Request $request, Store $store): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $data = $this->validated($request);
        $group = DB::transaction(function () use ($store, $data): ModifierGroup {
            $group = $store->modifierGroups()->create($this->attributes($data));
            foreach ($data['options'] ?? [] as $option) {
                $group->options()->create(['name' => $option['name'], 'name_ar' => $option['nameAr'] ?? null, 'price_delta' => $option['priceDelta']]);
            }

            return $group->load('options');
        });

        return response()->json(['data' => CatalogPayload::modifierGroup($group)], 201);
    }

    public function update(Request $request, Store $store, string $groupId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $group = $store->modifierGroups()->whereKey($groupId)->firstOrFail();
        $data = $this->validated($request, true);
        $group->update($this->attributes($data));

        return response()->json(['data' => CatalogPayload::modifierGroup($group->refresh()->load('options'))]);
    }

    public function destroy(Request $request, Store $store, string $groupId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $group = $store->modifierGroups()->whereKey($groupId)->firstOrFail();
        if ($group->products()->exists()) {
            throw ValidationException::withMessages(['group' => ['Archive products or unlink this modifier group first.']]);
        }
        DB::transaction(function () use ($group): void {
            $group->options()->delete();
            $group->delete();
        });

        return response()->json(['data' => ['ok' => true]]);
    }

    public function addOption(Request $request, Store $store, string $groupId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $group = $store->modifierGroups()->whereKey($groupId)->firstOrFail();
        $data = $request->validate(['name' => ['required', 'string', 'max:120'], 'nameAr' => ['nullable', 'string', 'max:120'], 'priceDelta' => ['required', 'numeric', Money::SIGNED]]);
        $option = $group->options()->create(['name' => $data['name'], 'name_ar' => $data['nameAr'] ?? null, 'price_delta' => $data['priceDelta']]);

        return response()->json(['data' => CatalogPayload::modifierOption($option)], 201);
    }

    public function removeOption(Request $request, Store $store, string $groupId, string $optionId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $group = $store->modifierGroups()->whereKey($groupId)->firstOrFail();
        $option = $group->options()->whereKey($optionId)->firstOrFail();
        $option->delete();

        return response()->json(['data' => ['ok' => true]]);
    }

    private function validated(Request $request, bool $partial = false): array
    {
        $required = $partial ? 'sometimes' : 'required';
        $data = $request->validate([
            'name' => [$required, 'string', 'max:120'],
            'nameAr' => ['nullable', 'string', 'max:120'],
            'selectionType' => [$required, Rule::in(['single', 'multiple'])],
            'required' => [$required, 'boolean'], 'minSelect' => ['nullable', 'integer', 'min:0'],
            'maxSelect' => ['nullable', 'integer', 'min:1'], 'options' => ['sometimes', 'array'],
            'options.*.name' => ['required', 'string', 'max:120'], 'options.*.nameAr' => ['nullable', 'string', 'max:120'], 'options.*.priceDelta' => ['required', 'numeric', Money::SIGNED],
        ]);
        if (isset($data['minSelect'], $data['maxSelect']) && $data['minSelect'] > $data['maxSelect']) {
            throw ValidationException::withMessages(['maxSelect' => ['Maximum selections must be at least the minimum.']]);
        }

        return $data;
    }

    private function attributes(array $data): array
    {
        $attributes = [];
        foreach (collect($data)->except('options') as $key => $value) {
            $attributes[match ($key) {
                'selectionType' => 'selection_type', 'nameAr' => 'name_ar', 'minSelect' => 'min_select', 'maxSelect' => 'max_select', default => $key
            }] = $value;
        }

        return $attributes;
    }
}
