<?php

use App\Modules\DocEditor\DocEditorController as E;
use Illuminate\Support\Facades\Route;

// Editor de .docx (ONLYOFFICE): sessão pelo app; arquivo e retorno pelo ONLYOFFICE, com token na URL e JWT.
Route::get('doc-editor/status', [E::class, 'status']);
Route::post('doc-editor/sessions', [E::class, 'open']);
Route::post('doc-editor/sessions/{key}/finish', [E::class, 'finish']);
Route::get('doc-editor/files/{token}', [E::class, 'file']);
Route::post('doc-editor/callback/{token}', [E::class, 'callback']);
