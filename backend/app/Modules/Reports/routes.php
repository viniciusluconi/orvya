<?php

use App\Modules\Reports\ReportsController as R;
use Illuminate\Support\Facades\Route;

Route::get('reports/consultations/export', [R::class, 'exportConsultations']);
Route::get('reports/{type}/count', [R::class, 'count']);
Route::get('reports/{type}/print', [R::class, 'print']);
