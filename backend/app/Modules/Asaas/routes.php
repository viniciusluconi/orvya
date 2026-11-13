<?php

use App\Modules\Asaas\AsaasWebhooksController as W;
use App\Modules\Asaas\TenantAsaasController as A;
use App\Modules\Asaas\TenantChargesController as C;
use Illuminate\Support\Facades\Route;

Route::post('webhooks/asaas', [W::class, 'platformDefault']);
Route::post('webhooks/asaas/platform', [W::class, 'platform']);
Route::post('webhooks/asaas/tenant/{tenantId}', [W::class, 'tenant']);

// `accounts/{id}/charge-provider` é a rota neutra; `accounts/{id}/asaas`, sinônimo. `asaas-charge` é sinônimo de `charge`.
foreach (['charge-provider', 'asaas'] as $p) {
    Route::get("financial/accounts/{id}/$p", [A::class, 'view']);
    Route::post("financial/accounts/{id}/$p/test", [A::class, 'test']);
    Route::post("financial/accounts/{id}/$p/connect", [A::class, 'connect']);
    Route::put("financial/accounts/{id}/$p", [A::class, 'connectPut']);
    Route::put("financial/accounts/{id}/$p/settings", [A::class, 'settings']);
    Route::post("financial/accounts/{id}/$p/webhook/verify", [A::class, 'verify']);
    Route::delete("financial/accounts/{id}/$p", [A::class, 'disconnect']);
}
foreach (['charge', 'asaas-charge'] as $p) {
    Route::post("financial/entries/{id}/$p", [A::class, 'chargeEntry']);
    Route::get("financial/entries/{id}/$p", [A::class, 'getEntry']);
    Route::delete("financial/entries/{id}/$p", [A::class, 'cancelEntry']);
}
Route::post('financial/entries/{id}/charge/simulate-payment', [A::class, 'simulateEntry']);
foreach (['charge', 'asaas-charge'] as $p) {
    Route::post("financial/bills/{id}/$p", [A::class, 'chargeBill']);
    Route::get("financial/bills/{id}/$p", [A::class, 'getBill']);
    Route::delete("financial/bills/{id}/$p", [A::class, 'cancelBill']);
}
Route::post('financial/bills/{id}/charge/simulate-payment', [A::class, 'simulateBill']);

Route::get('financial/charges/summary', [C::class, 'summary']);
Route::get('financial/charges', [C::class, 'list']);
Route::get('financial/charges/export', [C::class, 'export']);
Route::get('financial/charges/boletos', [C::class, 'boletos']);
Route::get('financial/charges/municipal-services', [C::class, 'municipalServices']);
Route::get('financial/charges/sync', [C::class, 'syncStatus']);
Route::post('financial/charges/sync', [C::class, 'sync']);
Route::post('financial/charges/{id}/link-entry', [C::class, 'linkEntry']);
// Cobranças × cadastro de contatos: pagador e contatos com o mesmo CPF/CNPJ, vínculo, cadastro do pagador e a aba do contato.
Route::get('financial/charges/contacts/{contactId}', [C::class, 'byContact']);
Route::get('financial/charges/{id}/contact', [C::class, 'contactCandidates']);
Route::post('financial/charges/{id}/contact', [C::class, 'linkContact']);
Route::post('financial/charges/{id}/contact/new', [C::class, 'createContact']);
Route::post('financial/charges', [C::class, 'create']);
Route::post('financial/charges/bulk-delete', [C::class, 'removeMany']);
Route::get('financial/charges/carnets/{carnetId}', [C::class, 'carnet']);
Route::post('financial/charges/carnets/{carnetId}/cancel', [C::class, 'cancelCarnet']);
Route::post('financial/charges/carnets/{carnetId}/notes', [C::class, 'carnetNote']);
Route::post('financial/charges/carnets/{carnetId}/resend', [C::class, 'carnetResend']);
Route::get('financial/charges/{id}/detail', [C::class, 'detail']);
Route::post('financial/charges/{id}/settle', [C::class, 'settle']);
Route::post('financial/charges/{id}/due-date', [C::class, 'dueDate']);
Route::post('financial/charges/{id}/notes', [C::class, 'note']);
Route::post('financial/charges/{id}/resend', [C::class, 'resend']);
Route::put('financial/charges/{id}', [C::class, 'update']);
Route::delete('financial/charges/{id}', [C::class, 'remove']);
Route::get('financial/charges/{id}/invoice', [C::class, 'invoice']);
Route::post('financial/charges/{id}/invoice', [C::class, 'issueInvoice']);
