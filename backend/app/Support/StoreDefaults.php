<?php

namespace App\Support;

use App\Models\Store;

final class StoreDefaults
{
    public static function resolved(Store $store, ?array $input = null): array
    {
        // Merge the named groups only. Lists such as availableLocales replace the previous list in full.
        $settings = self::settings($store);
        $source = $input ?? $store->settings ?? [];
        foreach ($settings as $group => $fields) {
            foreach ($fields as $key => $default) {
                $settings[$group][$key] = $source[$group][$key] ?? $default;
                if (is_string($default) && array_key_exists($key, $source[$group] ?? []) && $source[$group][$key] === null) {
                    $settings[$group][$key] = '';
                }
            }
        }

        return $settings;
    }

    public static function settings(Store $store): array
    {
        return [
            'profile' => ['storeName' => $store->name, 'storeNameAr' => $store->name_ar ?? '', 'businessType' => $store->business_type ?? '', 'phone' => $store->phone ?? '', 'taxNumber' => $store->tax_number ?? '', 'address' => $store->address ?? ''],
            'appearance' => [
                'primary' => '254 56% 52%',
                'primaryGlow' => '253 66% 56%',
                'primarySoft' => '254 100% 96%',
                'accent' => '255 54% 45%',
                'accentForeground' => '0 0% 100%',
                'accentSoft' => '254 100% 96%',
                'sidebarBackground' => '253 32% 17%',
                'sidebarForeground' => '251 91% 95%',
                'sidebarMutedForeground' => '251 20% 79%',
                'sidebarActiveBackground' => '253 100% 90%',
                'sidebarActiveForeground' => '256 53% 22%',
            ],
            'sidebar' => ['displayName' => $store->name, 'tagline' => $store->business_type ?? '', 'logoInitials' => mb_strtoupper(mb_substr($store->name, 0, 2)), 'logoPlaceholder' => mb_strtoupper(mb_substr($store->name, 0, 2)), 'logoUrl' => $store->logo_url ?? ''],
            'currency' => ['code' => $store->currency, 'available' => ['ILS', 'USD', 'JOD']],
            'localization' => ['defaultLocale' => 'ar', 'availableLocales' => ['ar', 'en'], 'timezone' => StoreTime::DEFAULT_TIMEZONE],
            'payments' => ['cashEnabled' => true, 'cardEnabled' => true, 'debtEnabled' => true, 'storeCreditEnabled' => true],
            'receipt' => ['enabled' => true, 'autoPrint' => false, 'paperWidth' => '80mm', 'includeLogo' => true, 'includeTaxNumber' => true, 'includeAddress' => true, 'includePhone' => true, 'includeCashier' => true, 'footerNote' => '', 'placeholder' => ''],
            'roles' => ['enabled' => false, 'placeholder' => ''],
            'presets' => ['enabled' => true, 'businessTypes' => [], 'categories' => []],
            'operations' => ['ownerQuestions' => false, 'operatingMode' => 'hybrid', 'inventoryMode' => 'both', 'inputMode' => 'hybrid', 'permissionMode' => 'cashier_self_service'],
            'discounts' => ['cashierMaxPercent' => 10],
            'cashControl' => [
                'blindClose' => false,
                'denominationCountEnabled' => true,
                'varianceApprovalThreshold' => 5,
                'blockCloseWithHeldOrders' => true,
            ],
        ];
    }
}
