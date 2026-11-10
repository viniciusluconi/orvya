<?php

use App\Modules\Search\SearchController as S;
use App\Modules\Search\SuggestController as G;
use Illuminate\Support\Facades\Route;

Route::get('suggest', [G::class, 'suggest']);
Route::get('lookups/members', [G::class, 'members']);
Route::get('lookups/teams', [G::class, 'teams']);
Route::post('stakeholder-roles', [G::class, 'createRole']);

Route::get('search', [S::class, 'search']);
