<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class StoreOnlineMenu extends Model
{
    use HasUlids;

    protected $fillable = [
        'store_id', 'slug', 'enabled', 'whatsapp_number', 'default_locale', 'timezone',
        'service_modes', 'menu_note', 'menu_note_ar', 'ordering_note', 'ordering_note_ar',
        'appearance', 'schedule', 'availability_override', 'published_at',
    ];

    protected function casts(): array
    {
        return [
            'enabled' => 'boolean', 'service_modes' => 'array', 'appearance' => 'array', 'schedule' => 'array',
            'published_at' => 'datetime',
        ];
    }

    public function store(): BelongsTo
    {
        return $this->belongsTo(Store::class);
    }
}
