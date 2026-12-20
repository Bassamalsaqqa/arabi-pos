<?php

namespace App\Console\Commands;

use App\Models\PlatformAdmin;
use App\Models\Store;
use App\Models\Tenant;
use App\Models\User;
use App\Support\CatalogPresetService;
use App\Support\PlatformBillingService;
use App\Support\StoreDefaults;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

class SeedDevelopmentAccounts extends Command
{
    protected $signature = 'app:seed-dev';

    protected $description = 'Create documented local-only administrator and merchant accounts';

    public function handle(CatalogPresetService $presets, PlatformBillingService $billing): int
    {
        if (app()->isProduction()) {
            $this->error('Development accounts cannot be created in production.');

            return self::FAILURE;
        }

        DB::transaction(function () use ($presets, $billing): void {
            $admin = PlatformAdmin::updateOrCreate(
                ['email' => 'admin@palsync.test'],
                ['name' => 'Development Admin', 'password' => 'admin123', 'active' => true],
            );
            $admin->tokens()->delete();

            $tenant = Tenant::updateOrCreate(
                ['company_code' => 'demo-shop'],
                [
                    'name' => 'Demo Shop', 'name_ar' => 'Demo Shop',
                    'owner_name' => 'Development Owner', 'owner_email' => 'owner@palsync.test',
                    'city' => 'Ramallah', 'plan' => 'trial', 'status' => 'active',
                ],
            );
            $store = Store::firstOrCreate(
                ['tenant_id' => $tenant->id, 'name' => 'Main Branch'],
                ['name_ar' => 'Main Branch', 'currency' => 'ILS'],
            );
            if (! $store->settings) {
                $store->update(['settings' => StoreDefaults::settings($store)]);
            }
            if (! $store->categories()->exists()) {
                $presets->seed($store, 'cafe');
            }
            $owner = User::updateOrCreate(
                ['tenant_id' => $tenant->id, 'username' => 'owner'],
                [
                    'name' => 'Development Owner', 'email' => 'owner@palsync.test',
                    'password' => 'owner123', 'active' => true,
                ],
            );
            $owner->stores()->syncWithoutDetaching([$store->id => ['role' => 'owner']]);
            $owner->tokens()->delete();
            $billing->initialSubscription($tenant);
        });

        $this->info('Development accounts are ready. See docs/LOCAL_DEVELOPMENT.md.');

        return self::SUCCESS;
    }
}
