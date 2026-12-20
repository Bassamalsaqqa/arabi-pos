<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;

class Payment extends Model
{
    use HasUlids;

    protected $fillable = ['order_id', 'terminal_reference', 'method', 'amount', 'tendered_amount', 'change_amount', 'customer_id'];

    protected function casts(): array
    {
        return ['amount' => 'float', 'tendered_amount' => 'float', 'change_amount' => 'float'];
    }
}
