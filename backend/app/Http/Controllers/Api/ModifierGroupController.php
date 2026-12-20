<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ModifierGroup;
use App\Models\Store;
use App\Support\CatalogAction;
use App\Support\CatalogPayload;
use App\Support\ModifierRules;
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
        return $this->save($request, $store);
    }

    public function update(Request $request, Store $store, string $groupId): JsonResponse
    {
        return $this->save($request, $store, $groupId);
    }

    private function save(Request $request, Store $store, ?string $groupId = null): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $required = $groupId ? 'sometimes' : 'required';
        $data = $request->validate([
            'name' => [$required, 'string', 'max:120'], 'nameAr' => ['nullable', 'string', 'max:120'],
            'selectionType' => [$required, Rule::in(['single', 'multiple'])],
            'required' => [$required, 'boolean'], 'minSelect' => ['nullable', 'integer', 'between:0,100'],
            'maxSelect' => ['nullable', 'integer', 'between:1,100'],
            'version' => [$groupId ? 'required_with:options' : 'prohibited', 'string', 'size:64'],
            'options' => ['sometimes', 'array', 'max:100'], 'options.*.id' => ['sometimes', 'ulid', 'distinct'],
            ...$this->optionRules('options.*.'),
        ]);
        $action = $groupId ? 'catalog.modifiers_updated' : 'catalog.modifiers_created';
        $log = CatalogAction::record($request, $store, $action, 'modifier_group', function () use ($store, $data, $groupId) {
            $group = $groupId ? $store->modifierGroups()->whereKey($groupId)->lockForUpdate()->firstOrFail() : $store->modifierGroups()->make();
            if ($groupId && isset($data['options']) && ($data['version'] ?? null) !== CatalogPayload::modifierGroup($group)['version']) {
                throw ValidationException::withMessages(['version' => ['The group changed. Review the latest choices.']]);
            }
            $group->fill(collect($data)->except(['version', 'options'])->mapWithKeys(fn ($v, $k) => [str($k)->snake()->toString() => $v])->all());
            ModifierRules::check($group, isset($data['options']) ? count($data['options']) : ($groupId ? $group->options()->count() : 0));
            $group->save();
            if (isset($data['options'])) {
                $this->replaceOptions($group, $data['options']);
            }

            return [$group->id, ['name' => $group->name]];
        });
        $group = $store->modifierGroups()->whereKey($log->target_id)->firstOrFail();

        return response()->json(['data' => CatalogPayload::modifierGroup($group)], ! $groupId && $log->wasRecentlyCreated ? 201 : 200);
    }

    // Keeping IDs stable lets a held ticket recheck the original choices and prices.
    private function replaceOptions(ModifierGroup $group, array $rows): void
    {
        $previous = $group->options()->lockForUpdate()->get()->keyBy('id');
        foreach ($rows as $row) {
            $attributes = $this->optionFields($row);
            if (! isset($row['id'])) {
                $group->options()->create($attributes);
            } elseif ($option = $previous->pull($row['id'])) {
                $option->update($attributes);
            } else {
                throw ValidationException::withMessages(['options' => ['Choose options belonging to this group.']]);
            }
        }
        foreach ($previous as $option) {
            $option->delete();
        }
    }

    public function destroy(Request $request, Store $store, string $groupId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        DB::transaction(function () use ($store, $groupId) {
            Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $group = $store->modifierGroups()->whereKey($groupId)->lockForUpdate()->firstOrFail();
            if ($group->products()->exists()) {
                throw ValidationException::withMessages(['group' => ['Unlink this group from all products first.']]);
            }
            $group->options()->delete();
            $group->delete();
        });

        return response()->json(['data' => ['ok' => true]]);
    }

    public function addOption(Request $request, Store $store, string $groupId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        $fields = $this->optionFields($request->validate($this->optionRules()));
        $log = CatalogAction::record($request, $store, 'catalog.option_created', 'modifier_option', function () use ($store, $groupId, $fields) {
            $group = $store->modifierGroups()->whereKey($groupId)->lockForUpdate()->firstOrFail();
            if ($group->options()->count() >= 100) {
                throw ValidationException::withMessages(['options' => ['Use at most 100 choices per group.']]);
            }
            $option = $group->options()->create($fields);

            return [$option->id, ['groupId' => $groupId]];
        });
        $option = $store->modifierGroups()->whereKey($groupId)->firstOrFail()->options()->whereKey($log->target_id)->firstOrFail();

        return response()->json(['data' => CatalogPayload::modifierOption($option)], $log->wasRecentlyCreated ? 201 : 200);
    }

    public function removeOption(Request $request, Store $store, string $groupId, string $optionId): JsonResponse
    {
        abort_unless($request->user()->tokenCan('catalog.write'), 403);
        DB::transaction(function () use ($store, $groupId, $optionId) {
            Store::whereKey($store->id)->lockForUpdate()->firstOrFail();
            $group = $store->modifierGroups()->whereKey($groupId)->lockForUpdate()->firstOrFail();
            $option = $group->options()->whereKey($optionId)->firstOrFail();
            ModifierRules::check($group, $group->options()->count() - 1);
            $option->delete();
        });

        return response()->json(['data' => ['ok' => true]]);
    }

    private function optionRules(string $prefix = ''): array
    {
        return [
            $prefix.'name' => ['required', 'string', 'max:120'],
            $prefix.'nameAr' => ['nullable', 'string', 'max:120'],
            $prefix.'priceDelta' => ['required', 'numeric', Money::SIGNED],
        ];
    }

    private function optionFields(array $data): array
    {
        return ['name' => $data['name'], 'name_ar' => $data['nameAr'] ?? null, 'price_delta' => $data['priceDelta']];
    }
}
