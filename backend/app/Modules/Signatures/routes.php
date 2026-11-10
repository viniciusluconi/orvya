<?php

use App\Modules\Signatures\PublicSignaturesController as P;
use App\Modules\Signatures\SignatureCertificateController as Cert;
use App\Modules\Signatures\SignaturesController as C;
use Illuminate\Support\Facades\Route;

Route::get('signatures', [C::class, 'list']);
Route::post('signatures', [C::class, 'create']);
Route::post('signatures/upload', [C::class, 'upload']);
Route::post('signatures/batch', [C::class, 'batch']);
Route::get('signatures/{id}', [C::class, 'get']);
Route::put('signatures/{id}', [C::class, 'update']);
Route::put('signatures/{id}/fields', [C::class, 'fields']);
Route::post('signatures/{id}/send', [C::class, 'send']);
Route::post('signatures/{id}/cancel', [C::class, 'cancel']);
Route::delete('signatures/{id}', [C::class, 'remove']);
Route::post('signatures/{id}/retry', [C::class, 'retry']);
Route::post('signatures/{id}/signers/{signerId}/link', [C::class, 'link']);
Route::post('signatures/{id}/signers/{signerId}/resend', [C::class, 'resend']);
Route::get('signatures/{id}/pdf', [C::class, 'prepared']);
Route::get('signatures/{id}/files/{kind}', [C::class, 'file']);
Route::get('signatures/{id}/signers/{signerId}/id-photos/{side}', [C::class, 'photo']);

Route::post('public/signatures/verify', [P::class, 'verify']);
Route::get('public/signatures/{token}', [P::class, 'state']);
Route::get('public/signatures/{token}/document', [P::class, 'document']);
Route::get('public/signatures/{token}/final', [P::class, 'final']);
Route::post('public/signatures/{token}/code', [P::class, 'code']);
Route::post('public/signatures/{token}/sign', [P::class, 'sign']);
Route::post('public/signatures/{token}/refuse', [P::class, 'refuse']);
Route::post('public/signatures/{token}/id-photos', [P::class, 'photo']);

Route::get('platform/signature-certificate', [Cert::class, 'status']);
Route::post('platform/signature-certificate', [Cert::class, 'install']);
