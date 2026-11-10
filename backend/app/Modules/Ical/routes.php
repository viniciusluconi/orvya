<?php

use App\Modules\Ical\IcalController as I;
use Illuminate\Support\Facades\Route;

Route::get('ical/{token}.ics', [I::class, 'feed']);
