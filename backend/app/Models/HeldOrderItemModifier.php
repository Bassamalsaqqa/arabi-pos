<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class HeldOrderItemModifier extends Model
{
    use HasUlids;

    protected $fillable = [
        'held_order_item_id', 'group_id', 'option_id', 'name', 'price_delta',
    ];

    protected function casts(): array
    {
        return ['price_delta' => 'float'];
    }
}
