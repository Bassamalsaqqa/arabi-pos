<?php

namespace App\Console\Commands;

use App\Models\Order;
use App\Models\PlatformInvoice;
use App\Models\StoreOnlineMenu;
use App\Models\Tenant;
use App\Support\PlatformOverview;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

final class TenantImpact extends Command
{
    protected $signature = 'tenant:impact {id : Exact tenant ULID}';

    protected $description = 'Read one current tenant’s aggregate history and commercial overview';

    public function handle(): int
    {
        $id = $this->argument('id');
        $report = DB::transaction(function () use ($id) {
            $tenant = Str::isUlid($id) ? Tenant::find($id, ['id', 'is_practice']) : null;
            if (! $tenant || $tenant->id !== $id) {
                return null;
            }

            $stores = $tenant->stores()->withTrashed()->select('stores.id');
            $totals = PlatformOverview::totals($id);
            unset($totals['attention']);

            return [
                'practice' => $tenant->is_practice,
                'stores' => (clone $stores)->count(),
                'orders' => Order::whereIn('store_id', $stores)->count(),
                'enabledMenus' => StoreOnlineMenu::whereIn('store_id', $stores)->where('enabled', true)->count(),
                'invoices' => PlatformInvoice::where('tenant_id', $id)->count(),
                'overview' => $totals,
            ];
        });
        if ($report === null) {
            $this->error('Exact current tenant ID required.');

            return self::FAILURE;
        }

        $this->line(json_encode($report, JSON_THROW_ON_ERROR));

        return self::SUCCESS;
    }
}
