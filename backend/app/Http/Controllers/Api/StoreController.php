<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Support\Money;
use App\Support\StoreDefaults;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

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

        return DB::transaction(function () use ($request, $validated) {
            $store = Store::whereKey($request->attributes->get('store')->id)->lockForUpdate()->firstOrFail();
            $store->fill(collect($validated)->mapWithKeys(
                fn ($value, string $key): array => [match ($key) {
                    'nameAr' => 'name_ar', 'taxNumber' => 'tax_number',
                    'businessType' => 'business_type', 'logoUrl' => 'logo_url',
                    default => $key,
                } => $value],
            )->all());
            if ($store->settings !== null) {
                $settings = StoreDefaults::resolved($store);
                $settings['profile'] = StoreDefaults::settings($store)['profile'];
                $settings['sidebar']['logoUrl'] = $store->logo_url ?? '';
                $store->settings = $settings;
            }
            $store->save();

            return response()->json(['data' => $this->data($store)]);
        });
    }

    public function settings(Request $request): JsonResponse
    {
        $store = $request->attributes->get('store');

        return $this->settingsResponse($request, $store, StoreDefaults::resolved($store));
    }

    private function revision(array $settings): string
    {
        return hash('sha256', json_encode($settings, JSON_THROW_ON_ERROR));
    }

    private function settingsResponse(Request $request, Store $store, array $settings): JsonResponse
    {
        if (! $request->boolean('editor')) {
            return response()->json(['data' => $settings]);
        }
        abort_unless($request->user()->tokenCan('settings.manage'), 403);

        return response()->json(['data' => [
            'settings' => $settings,
            'currencyLocked' => $this->hasPostings($store), 'questionsAvailable' => config('app.owner_questions'),
            'revision' => $this->revision($settings),
        ]])->header('Cache-Control', 'private, no-store');
    }

    public function updateSettings(Request $request): JsonResponse
    {
        abort_unless($request->user()->tokenCan('settings.manage'), 403);
        $hsl = ['required', 'string', 'regex:/^(?:[0-9]|[1-9][0-9]|[12][0-9]{2}|3[0-5][0-9]|360) (?:[0-9]|[1-9][0-9]|100)% (?:[0-9]|[1-9][0-9]|100)%$/'];
        $validated = $request->validate([
            'revision' => [$request->boolean('editor') ? 'required' : 'sometimes', 'string', 'size:64'],
            'settings' => ['required', 'array:profile,appearance,sidebar,currency,localization,payments,receipt,roles,presets,operations,discounts,cashControl'],
            'settings.profile' => ['required', 'array:storeName,storeNameAr,businessType,phone,taxNumber,address'],
            'settings.profile.storeName' => ['required', 'string', 'max:160'],
            'settings.profile.storeNameAr' => ['sometimes', 'nullable', 'string', 'max:160'],
            'settings.profile.businessType' => ['present', 'nullable', 'string', 'max:80'],
            'settings.profile.phone' => ['present', 'nullable', 'string', 'max:40'],
            'settings.profile.taxNumber' => ['present', 'nullable', 'string', 'max:40'],
            'settings.profile.address' => ['present', 'nullable', 'string', 'max:255'],
            'settings.appearance' => ['required', 'array:primary,primaryGlow,primarySoft,accent,accentForeground,accentSoft,sidebarBackground,sidebarForeground,sidebarMutedForeground,sidebarActiveBackground,sidebarActiveForeground'],
            'settings.appearance.primary' => $hsl,
            'settings.appearance.primaryGlow' => $hsl,
            'settings.appearance.primarySoft' => $hsl,
            'settings.appearance.accent' => $hsl,
            'settings.appearance.accentForeground' => $hsl,
            'settings.appearance.accentSoft' => $hsl,
            'settings.appearance.sidebarBackground' => $hsl,
            'settings.appearance.sidebarForeground' => $hsl,
            'settings.appearance.sidebarMutedForeground' => $hsl,
            'settings.appearance.sidebarActiveBackground' => $hsl,
            'settings.appearance.sidebarActiveForeground' => $hsl,
            'settings.sidebar' => ['required', 'array:logoUrl,logoInitials,displayName,tagline,logoPlaceholder'],
            'settings.sidebar.logoUrl' => ['present', 'nullable', 'url', 'max:500'],
            'settings.sidebar.logoInitials' => ['sometimes', 'nullable', 'string', 'max:12'],
            'settings.sidebar.displayName' => ['present', 'nullable', 'string', 'max:160'],
            'settings.sidebar.tagline' => ['sometimes', 'nullable', 'string', 'max:160'],
            'settings.sidebar.logoPlaceholder' => ['sometimes', 'nullable', 'string', 'max:24'],
            'settings.currency' => ['required', 'array:code,available'],
            'settings.currency.code' => ['required', 'string', 'regex:/^[A-Z]{3}$/', 'in_array:settings.currency.available.*'],
            'settings.currency.available' => ['required', 'array', 'min:1', 'max:12'],
            'settings.currency.available.*' => ['required', 'string', 'distinct', 'regex:/^[A-Z]{3}$/'],
            'settings.localization' => ['required', 'array:defaultLocale,availableLocales,timezone'],
            'settings.localization.defaultLocale' => ['required', 'in:ar,en', 'in_array:settings.localization.availableLocales.*'],
            'settings.localization.availableLocales' => ['required', 'array', 'min:1', 'max:2'],
            'settings.localization.availableLocales.*' => ['required', 'distinct', 'in:ar,en'],
            'settings.localization.timezone' => ['required', 'timezone'],
            'settings.payments' => ['required', 'array:cashEnabled,cardEnabled,debtEnabled,storeCreditEnabled'],
            'settings.payments.cashEnabled' => ['required', 'boolean'],
            'settings.payments.cardEnabled' => ['required', 'boolean'],
            'settings.payments.debtEnabled' => ['required', 'boolean'],
            'settings.payments.storeCreditEnabled' => ['required', 'boolean'],
            'settings.receipt' => ['required', 'array:enabled,autoPrint,paperWidth,includeLogo,includeTaxNumber,includeAddress,includePhone,includeCashier,footerNote,placeholder'],
            'settings.receipt.enabled' => ['required', 'boolean'],
            'settings.receipt.autoPrint' => ['required', 'boolean'],
            'settings.receipt.paperWidth' => ['required', 'in:58mm,80mm'],
            'settings.receipt.includeLogo' => ['required', 'boolean'],
            'settings.receipt.includeTaxNumber' => ['required', 'boolean'],
            'settings.receipt.includeAddress' => ['required', 'boolean'],
            'settings.receipt.includePhone' => ['required', 'boolean'],
            'settings.receipt.includeCashier' => ['required', 'boolean'],
            'settings.receipt.footerNote' => ['present', 'nullable', 'string', 'max:500'],
            'settings.receipt.placeholder' => ['present', 'nullable', 'string', 'max:500'],
            'settings.roles' => ['required', 'array:enabled,placeholder'],
            'settings.roles.enabled' => ['required', 'boolean'],
            'settings.roles.placeholder' => ['present', 'nullable', 'string', 'max:500'],
            'settings.presets' => ['required', 'array:enabled,businessTypes,categories'],
            'settings.presets.enabled' => ['required', 'boolean'],
            'settings.presets.businessTypes' => ['present', 'array', 'max:30'],
            'settings.presets.businessTypes.*' => ['required', 'string', 'distinct', 'max:80'],
            'settings.presets.categories' => ['present', 'array', 'max:60'],
            'settings.presets.categories.*' => ['required', 'string', 'distinct', 'max:80'],
            'settings.operations' => ['required', 'array:operatingMode,inventoryMode,inputMode,permissionMode,ownerQuestions'],
            'settings.operations.ownerQuestions' => ['sometimes', 'boolean'],
            'settings.operations.operatingMode' => ['required', 'in:retail,food_service,hybrid'],
            'settings.operations.inventoryMode' => ['required', 'in:simple_stock,recipe_ingredients,both'],
            'settings.operations.inputMode' => ['required', 'in:touch_first,barcode_first,keyboard_mouse,hybrid'],
            'settings.operations.permissionMode' => ['required', 'in:cashier_self_service,manager_pin_optional'],
            'settings.discounts' => ['required', 'array:cashierMaxPercent'],
            'settings.discounts.cashierMaxPercent' => ['required', 'numeric', Money::AMOUNT, 'min:0', 'max:100'],
            'settings.cashControl' => ['required', 'array:blindClose,denominationCountEnabled,varianceApprovalThreshold,blockCloseWithHeldOrders'],
            'settings.cashControl.blindClose' => ['required', 'boolean'],
            'settings.cashControl.denominationCountEnabled' => ['required', 'boolean'],
            'settings.cashControl.varianceApprovalThreshold' => ['required', 'numeric', Money::AMOUNT, 'min:0', 'max:999999999.99'],
            'settings.cashControl.blockCloseWithHeldOrders' => ['required', 'boolean'],
        ]);

        return DB::transaction(function () use ($request, $validated) {
            $store = Store::whereKey($request->attributes->get('store')->id)->lockForUpdate()->firstOrFail();
            $values = $validated['settings'];
            $values['operations']['ownerQuestions'] = (bool) ($values['operations']['ownerQuestions'] ?? data_get($store->settings, 'operations.ownerQuestions', false));
            $settings = StoreDefaults::resolved($store, $values);
            if (isset($validated['revision'])) {
                $current = StoreDefaults::resolved($store);
                if ($this->revision($settings) === $this->revision($current)) {
                    return $this->settingsResponse($request, $store, $current);
                }
                if ($validated['revision'] !== $this->revision($current)) {
                    throw ValidationException::withMessages(['revision' => ['Settings changed since this form was loaded.']]);
                }
            }
            if (! array_filter($settings['payments'])) {
                throw ValidationException::withMessages(['settings.payments' => ['Enable at least one payment method.']]);
            }
            if ($settings['currency']['code'] !== $store->currency && $this->hasPostings($store)) {
                throw ValidationException::withMessages(['settings.currency.code' => ['Currency is fixed after the first posting.']]);
            }
            $profile = $settings['profile'];
            $store->update([
                'settings' => $settings,
                'name' => $profile['storeName'], 'name_ar' => $profile['storeNameAr'] ?: null, 'business_type' => $profile['businessType'],
                'phone' => $profile['phone'], 'tax_number' => $profile['taxNumber'], 'address' => $profile['address'],
                'currency' => $settings['currency']['code'], 'logo_url' => $settings['sidebar']['logoUrl'] ?: null,
            ]);

            return $this->settingsResponse($request, $store, $settings);
        });
    }

    private function hasPostings(Store $store): bool
    {
        return $store->cashSessions()->exists() || $store->orders()->exists()
            || $store->expenses()->withTrashed()->exists() || $store->supplierBills()->exists()
            || $store->purchaseOrders()->exists() || $store->heldOrders()->exists()
            || DB::table('customer_store_credit_movements')->where('store_id', $store->id)->exists()
            || DB::table('customer_debt_movements')->where('store_id', $store->id)->exists();
    }

    private function data(Store $store): array
    {
        return [
            'id' => $store->id, 'tenantId' => $store->tenant_id, 'name' => $store->name,
            'nameAr' => $store->name_ar, 'currency' => $store->currency,
            'phone' => $store->phone, 'address' => $store->address,
            'taxNumber' => $store->tax_number, 'businessType' => $store->business_type,
            'logoUrl' => $store->logo_url,
            'settings' => StoreDefaults::resolved($store), 'questionsAvailable' => config('app.owner_questions'),
        ];
    }
}
