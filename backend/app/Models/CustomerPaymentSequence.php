<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class CustomerPaymentSequence extends Model
{
    protected $primaryKey = 'store_id';

    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = ['store_id', 'next_number'];
}
