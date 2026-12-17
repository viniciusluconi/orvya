<?php

use App\Modules\Matters\DemandsController as D;
use App\Modules\Matters\EconomicIndexesController as E;
use App\Modules\Matters\MattersController as M;
use App\Modules\Matters\MovementsController as H;
use Illuminate\Support\Facades\Route;

Route::post('matters/search', [M::class, 'search']);
Route::get('matters/export', [M::class, 'export']);
Route::get('matters/print', [M::class, 'print']);
Route::post('matters/bulk', [M::class, 'bulk']);
Route::post('matters', [M::class, 'create']);
Route::post('matters/import', [M::class, 'import']);
Route::post('matters/import/preview', [M::class, 'importPreview']);
Route::get('matters/import/template', [M::class, 'importTemplate']);
Route::post('matters/lookup', [M::class, 'lookup']);
Route::get('matters/{id}', [M::class, 'get']);
Route::put('matters/{id}', [M::class, 'update']);
Route::delete('matters/{id}', [M::class, 'remove']);
Route::post('matters/{id}/close', [M::class, 'close']);
Route::post('matters/{id}/reopen', [M::class, 'reopen']);
Route::patch('matters/{id}/important', [M::class, 'important']);
Route::patch('matters/{id}/honorary-banner', [M::class, 'banner']);
Route::get('matters/{id}/overview', [M::class, 'overview']);
Route::get('matters/{id}/peek', [M::class, 'peek']);
Route::get('matters/{id}/report', [M::class, 'report']);
Route::get('matters/{id}/parties/export', [M::class, 'exportParties']);
Route::get('matters/{id}/parties', [M::class, 'parties']);
Route::post('matters/{id}/parties', [M::class, 'addParty']);
Route::put('matters/{id}/parties/{partyId}', [M::class, 'updateParty']);
Route::delete('matters/{id}/parties/{partyId}', [M::class, 'removeParty']);
Route::get('matters/{id}/instances', [M::class, 'instances']);
Route::post('matters/{id}/instances', [M::class, 'addInstance']);
Route::post('matters/{id}/instances/{instanceId}/monitor', [M::class, 'monitorInstance']);
Route::delete('matters/{id}/instances/{instanceId}/monitor', [M::class, 'monitorInstanceOff']);
Route::patch('matters/{id}/current-instance', [M::class, 'currentInstance']);
Route::post('matters/{id}/monitor', [M::class, 'link']);
Route::delete('matters/{id}/monitor', [M::class, 'unlink']);
Route::post('matters/{id}/sync', [M::class, 'sync']);
Route::post('matters/{id}/attach', [M::class, 'attach']);
Route::post('matters/{id}/attach-to', [M::class, 'attachTo']);
Route::delete('matters/{id}/attach', [M::class, 'detach']);

Route::get('movements', [H::class, 'global']);
Route::get('matters/{id}/movements', [H::class, 'list']);
Route::get('matters/{id}/movements/{mid}/position', [H::class, 'position']);
Route::get('matters/{id}/court-documents', [H::class, 'courtDocumentsMany']);
Route::get('matters/{id}/movements/{mid}/court-documents', [H::class, 'courtDocuments']);
Route::get('matters/{id}/movements/{mid}/court-documents/{did}', [H::class, 'courtDocument']);
Route::post('matters/{id}/movements', [H::class, 'create']);
Route::put('matters/{id}/movements/{mid}', [H::class, 'update']);
Route::delete('matters/{id}/movements/{mid}', [H::class, 'remove']);

Route::get('reference/demand-types', [D::class, 'types']);
Route::get('matters/{id}/demands', [D::class, 'list']);
Route::get('matters/{id}/demands/export', [D::class, 'export']);
Route::post('matters/{id}/demands/recalculate', [D::class, 'recalc']);
Route::post('matters/{id}/demands', [D::class, 'create']);
Route::put('matters/{id}/demands/{did}', [D::class, 'update']);
Route::delete('matters/{id}/demands/{did}', [D::class, 'remove']);

Route::get('superadmin/economic-indexes', [E::class, 'list']);
Route::post('superadmin/economic-indexes/import', [E::class, 'import']);
