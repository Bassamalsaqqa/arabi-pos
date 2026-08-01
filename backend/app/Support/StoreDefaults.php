<?php

namespace App\Support;

use App\Models\Store;

final class StoreDefaults
{
    public static function settings(Store $store): array
    {
        return [
            'profile' => ['storeName' => $store->name, 'businessType' => $store->business_type ?? '', 'phone' => $store->phone ?? '', 'taxNumber' => $store->tax_number ?? '', 'address' => $store->address ?? ''],
            'appearance' => ['primary' => '234 70% 56%', 'primaryGlow' => '234 80% 66%', 'primarySoft' => '234 90% 95%', 'accent' => '262 70% 60%', 'accentForeground' => '0 0% 100%', 'accentSoft' => '262 80% 96%', 'sidebarBackground' => '222 30% 10%', 'sidebarForeground' => '220 16% 90%', 'sidebarMutedForeground' => '220 12% 68%', 'sidebarActiveBackground' => '234 40% 22%', 'sidebarActiveForeground' => '0 0% 100%'],
            'sidebar' => ['displayName' => $store->name, 'tagline' => $store->business_type ?? '', 'logoInitials' => mb_strtoupper(mb_substr($store->name, 0, 2)), 'logoPlaceholder' => mb_strtoupper(mb_substr($store->name, 0, 2)), 'logoUrl' => $store->logo_url ?? ''],
            'currency' => ['code' => $store->currency, 'available' => ['ILS', 'USD', 'JOD']],
            'localization' => ['defaultLocale' => 'ar', 'availableLocales' => ['ar', 'en']],
            'payments' => ['cashEnabled' => true, 'cardEnabled' => true, 'debtEnabled' => true, 'storeCreditEnabled' => true],
            'receipt' => ['enabled' => true, 'autoPrint' => false, 'paperWidth' => '80mm', 'includeLogo' => true, 'includeTaxNumber' => true, 'includeAddress' => true, 'includePhone' => true, 'includeCashier' => true, 'footerNote' => '', 'placeholder' => ''],
            'roles' => ['enabled' => false, 'placeholder' => ''],
            'presets' => ['enabled' => true, 'businessTypes' => [], 'categories' => []],
            'operations' => ['operatingMode' => 'hybrid', 'inventoryMode' => 'both', 'inputMode' => 'hybrid', 'permissionMode' => 'cashier_self_service'],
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
