<?php

use App\Modules\Acquisition\AcquisitionAdminController as A;
use App\Modules\Acquisition\AcquisitionController as C;
use App\Modules\Acquisition\AcquisitionPrivateController as P;
use Illuminate\Support\Facades\Route;

Route::get('public/acquisition/csrf', [C::class, 'csrf']);
Route::get('public/acquisition', [C::class, 'current']);
Route::post('public/acquisition', [C::class, 'update']);
Route::post('public/acquisition/stage', [C::class, 'stage']);

Route::get('acquisition/receipts', [P::class, 'receipts']);
Route::post('acquisition/complements', [P::class, 'complements']);
Route::get('acquisition/intent', [P::class, 'intent']);

Route::get('superadmin/acquisition', [A::class, 'summary']);
