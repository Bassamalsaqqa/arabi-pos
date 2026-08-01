<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;

class Store extends Model
{
    use HasUlids, SoftDeletes;

    protected $fillable = ['tenant_id', 'name', 'name_ar', 'currency', 'phone', 'address', 'tax_number', 'business_type', 'logo_url', 'settings'];

    protected function casts(): array
    {
        return ['settings' => 'array'];
    }

    public function tenant(): BelongsTo
    {
        return $this->belongsTo(Tenant::class);
    }

    public function users(): BelongsToMany
    {
        return $this->belongsToMany(User::class)->withPivot('role', 'pin')->withTimestamps();
    }

    public function categories(): HasMany
    {
        return $this->hasMany(Category::class);
    }

    public function products(): HasMany
    {
        return $this->hasMany(Product::class);
    }

    public function stockCounts(): HasMany
    {
        return $this->hasMany(StockCount::class);
    }

    public function modifierGroups(): HasMany
    {
        return $this->hasMany(ModifierGroup::class);
    }

    public function onlineMenu(): HasOne
    {
        return $this->hasOne(StoreOnlineMenu::class);
    }

    public function cashSessions(): HasMany
    {
        return $this->hasMany(CashSession::class);
    }

    public function customers(): HasMany
    {
        return $this->hasMany(Customer::class);
    }

    public function orders(): HasMany
    {
        return $this->hasMany(Order::class);
    }

    public function heldOrders(): HasMany
    {
        return $this->hasMany(HeldOrder::class);
    }

    public function integrationIncidents(): HasMany
    {
        return $this->hasMany(IntegrationIncident::class);
    }

    public function registers(): HasMany
    {
        return $this->hasMany(Register::class);
    }

    public function expenses(): HasMany
    {
        return $this->hasMany(Expense::class);
    }

    public function suppliers(): HasMany
    {
        return $this->hasMany(Supplier::class);
    }

    public function supplierBills(): HasMany
    {
        return $this->hasMany(SupplierBill::class);
    }

    public function purchaseOrders(): HasMany
    {
        return $this->hasMany(PurchaseOrder::class);
    }

    public function outboundInventoryTransfers(): HasMany
    {
        return $this->hasMany(InventoryTransfer::class, 'source_store_id');
    }

    public function inboundInventoryTransfers(): HasMany
    {
        return $this->hasMany(InventoryTransfer::class, 'destination_store_id');
    }
}
