<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUlids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class Expense extends Model
{
    use HasUlids, SoftDeletes;

    protected $fillable = ['store_id', 'cash_session_id', 'created_by_user_id', 'category', 'amount', 'payment_method', 'note'];

    protected function casts(): array
    {
        return ['amount' => 'float'];
    }
}
