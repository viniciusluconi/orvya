<?php

use App\Modules\Documents\DocumentsController as D;
use App\Modules\Documents\DocumentTemplatesController as T;
use Illuminate\Support\Facades\Route;

Route::get('document-templates', [T::class, 'list']);
Route::get('document-templates/variables', [T::class, 'variables']);
Route::get('document-templates/capabilities', [T::class, 'capabilities']);
Route::get('document-templates/docx-variables', [T::class, 'docxVariables']);
Route::post('document-templates/generated-title', [T::class, 'previewTitle']);
Route::post('document-templates/generated-missing', [T::class, 'missing']);
Route::post('document-templates/validate', [T::class, 'validate']);
Route::post('document-templates/docx', [T::class, 'createDocx']);
Route::post('document-templates/order', [T::class, 'order']);
Route::post('document-templates/{id}/docx', [T::class, 'updateDocx']);
Route::post('document-templates/{id}/duplicate', [T::class, 'duplicate']);
Route::get('document-templates/{id}/download', [T::class, 'download']);
Route::get('document-templates/{id}', [T::class, 'get']);
Route::post('document-templates/{id}/render', [T::class, 'render']);
Route::post('document-templates', [T::class, 'create']);
Route::put('document-templates/{id}', [T::class, 'update']);
Route::delete('document-templates/{id}', [T::class, 'remove']);

Route::get('documents', [D::class, 'list']);
Route::post('documents', [D::class, 'upload']);
Route::post('documents/link', [D::class, 'link']);
Route::post('documents/draft', [D::class, 'draft']);
Route::post('documents/from-template', [D::class, 'fromTemplate']);
Route::post('documents/generated', [D::class, 'generate']);
Route::post('documents/batch', [D::class, 'batch']);
Route::get('documents/{id}', [D::class, 'get']);
Route::post('documents/{id}/file', [D::class, 'replaceFile']);
Route::put('documents/{id}', [D::class, 'update']);
Route::delete('documents/{id}', [D::class, 'remove']);
Route::get('documents/{id}/download', [D::class, 'download']);
Route::get('documents/{id}/export', [D::class, 'export']);
