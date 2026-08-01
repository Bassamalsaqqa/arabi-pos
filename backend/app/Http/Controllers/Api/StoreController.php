<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Support\StoreDefaults;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class StoreController extends Controller
{
    public function show(Request $request): JsonResponse
    {
        return response()->json(['data' => $this->data($request->attributes->get('store'))]);
    }

    public function update(Request $request): JsonResponse
    {
        abort_unless($request->user()->tokenCan('settings.manage'), 403);

        $validated = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:160'],
            'nameAr' => ['sometimes', 'nullable', 'string', 'max:160'],
            'phone' => ['sometimes', 'nullable', 'string', 'max:40'],
            'address' => ['sometimes', 'nullable', 'string', 'max:255'],
            'taxNumber' => ['sometimes', 'nullable', 'string', 'max:40'],
            'businessType' => ['sometimes', 'nullable', 'string', 'max:80'],
            'logoUrl' => ['sometimes', 'nullable', 'url', 'max:500'],
        ]);

        $store = $request->attributes->get('store');
        $store->update(collect($validated)->mapWithKeys(
            fn ($value, string $key): array => [match ($key) {
                'nameAr' => 'name_ar', 'taxNumber' => 'tax_number',
                'businessType' => 'business_type', 'logoUrl' => 'logo_url',
                default => $key,
            } => $value],
        )->all());

        return response()->json(['data' => $this->data($store->refresh())]);
    }

    public function settings(Request $request): JsonResponse
    {
        $store = $request->attributes->get('store');

        return response()->json(['data' => array_replace_recursive(
            StoreDefaults::settings($store),
            $store->settings ?? [],
        )]);
    }

    public function updateSettings(Request $request): JsonResponse
    {
        abort_unless($request->user()->tokenCan('settings.manage'), 403);
        $validated = $request->validate(['settings' => ['required', 'array']]);
        $request->validate([
            'settings.discounts.cashierMaxPercent' => ['sometimes', 'numeric', 'min:0', 'max:100'],
            'settings.cashControl.blindClose' => ['sometimes', 'boolean'],
            'settings.cashControl.denominationCountEnabled' => ['sometimes', 'boolean'],
            'settings.cashControl.varianceApprovalThreshold' => ['sometimes', 'numeric', 'min:0'],
            'settings.cashControl.blockCloseWithHeldOrders' => ['sometimes', 'boolean'],
            'settings.receipt.enabled' => ['sometimes', 'boolean'],
            'settings.receipt.autoPrint' => ['sometimes', 'boolean'],
            'settings.receipt.paperWidth' => ['sometimes', 'in:58mm,80mm'],
            'settings.receipt.includeLogo' => ['sometimes', 'boolean'],
            'settings.receipt.includeTaxNumber' => ['sometimes', 'boolean'],
            'settings.receipt.includeAddress' => ['sometimes', 'boolean'],
            'settings.receipt.includePhone' => ['sometimes', 'boolean'],
            'settings.receipt.includeCashier' => ['sometimes', 'boolean'],
            'settings.receipt.footerNote' => ['sometimes', 'nullable', 'string', 'max:500'],
        ]);
        $store = $request->attributes->get('store');
        $settings = array_replace_recursive(StoreDefaults::settings($store), $validated['settings']);
        unset($settings['operations']['managerPin']);
        $profile = $settings['profile'];
        $store->update([
            'settings' => $settings,
            'name' => $profile['storeName'], 'business_type' => $profile['businessType'],
            'phone' => $profile['phone'], 'tax_number' => $profile['taxNumber'], 'address' => $profile['address'],
            'currency' => $settings['currency']['code'], 'logo_url' => $settings['sidebar']['logoUrl'] ?: null,
        ]);

        return response()->json(['data' => $settings]);
    }

    private function data(Store $store): array
    {
        return [
            'id' => $store->id, 'tenantId' => $store->tenant_id, 'name' => $store->name,
            'nameAr' => $store->name_ar, 'currency' => $store->currency,
            'phone' => $store->phone, 'address' => $store->address,
            'taxNumber' => $store->tax_number, 'businessType' => $store->business_type,
            'logoUrl' => $store->logo_url,
            'settings' => array_replace_recursive(StoreDefaults::settings($store), $store->settings ?? []),
        ];
    }
}
