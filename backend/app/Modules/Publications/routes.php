<?php

use App\Modules\Publications\PublicationsController as P;
use App\Modules\Publications\PublicationSearchesController as S;
use Illuminate\Support\Facades\Route;

Route::get('publication-searches', [S::class, 'list']);
Route::post('publication-searches', [S::class, 'create']);
Route::put('publication-searches/{id}', [S::class, 'update']);
Route::delete('publication-searches/{id}', [S::class, 'remove']);

Route::get('publications', [P::class, 'list']);
Route::get('publications/counts', [P::class, 'counts']);
Route::post('publications/import', [P::class, 'import']);
Route::get('publications/{id}', [P::class, 'get']);
Route::get('publications/{id}/suggestions', [P::class, 'suggestions']);
Route::get('publications/{id}/neighbors', [P::class, 'neighbors']);
Route::post('publications/{id}/link', [P::class, 'link']);
Route::post('publications/{id}/assign', [P::class, 'assign']);
Route::post('publications/{id}/complete', [P::class, 'complete']);
Route::post('publications/{id}/exclude', [P::class, 'exclude']);
Route::post('publications/{id}/discard', [P::class, 'discard']);
Route::post('publications/{id}/restore', [P::class, 'restore']);
