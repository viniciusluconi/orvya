<?php

use App\Modules\Coupons\CouponsController as C;
use Illuminate\Support\Facades\Route;

Route::get('superadmin/coupons', [C::class, 'list']);
Route::get('superadmin/coupons/{id}', [C::class, 'detail']);
Route::post('superadmin/coupons', [C::class, 'create']);
Route::patch('superadmin/coupons/{id}', [C::class, 'update']);
Route::delete('superadmin/coupons/{id}', [C::class, 'remove']);
