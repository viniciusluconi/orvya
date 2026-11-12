<?php

use App\Modules\Subscription\BillingAdminController as A;
use App\Modules\Subscription\SubscriptionController as C;
use Illuminate\Support\Facades\Route;

Route::get('subscription', [C::class, 'current']);
Route::get('subscription/invoices', [C::class, 'invoices']);
Route::get('subscription/invoices/{id}/pix', [C::class, 'pix']);
Route::get('subscription/invoices/{id}/boleto', [C::class, 'boleto']);
Route::post('subscription/invoices/{id}/card', [C::class, 'payWithCard']);
Route::post('subscription/checkout/preview', [C::class, 'previewCheckout']);
Route::post('subscription/checkout', [C::class, 'checkout']);
Route::delete('subscription/checkout', [C::class, 'abandonCheckout']);
Route::post('subscription/change-plan/preview', [C::class, 'previewChangePlan']);
Route::post('subscription/change-plan', [C::class, 'changePlan']);
Route::post('subscription/cancel', [C::class, 'cancel']);
Route::post('subscription/reactivate', [C::class, 'reactivate']);
Route::post('subscription/undo-cancel', [C::class, 'reactivate']);
Route::delete('subscription/scheduled-change', [C::class, 'cancelScheduled']);
Route::post('subscription/billing-type', [C::class, 'billingType']);

Route::get('superadmin/subscriptions', [A::class, 'subscriptions']);
Route::get('superadmin/subscriptions/export.csv', [A::class, 'subscriptionsCsv']);
Route::get('superadmin/subscriptions/{id}', [A::class, 'subscription']);
Route::post('superadmin/subscriptions/{id}/change-plan/preview', [A::class, 'previewChangePlan']);
Route::post('superadmin/subscriptions/{id}/change-plan', [A::class, 'changePlan']);
Route::post('superadmin/subscriptions/{id}/cancel', [A::class, 'cancel']);
Route::post('superadmin/subscriptions/{id}/reactivate', [A::class, 'reactivate']);
Route::post('superadmin/subscriptions/{id}/billing-type', [A::class, 'billingType']);
Route::post('superadmin/subscriptions/{id}/sync', [A::class, 'sync']);
Route::post('superadmin/subscriptions/{id}/abandon-checkout', [A::class, 'abandonCheckout']);
Route::delete('superadmin/subscriptions/{id}/scheduled-change', [A::class, 'cancelScheduled']);
Route::post('superadmin/subscriptions/{id}/checkout/preview', [A::class, 'previewCheckout']);
Route::post('superadmin/subscriptions/{id}/checkout', [A::class, 'adminCheckout']);
Route::post('superadmin/subscriptions/{id}/retry-checkout', [A::class, 'retryCheckout']);

Route::get('superadmin/invoices', [A::class, 'invoiceList']);
Route::get('superadmin/invoices/export.csv', [A::class, 'invoiceCsv']);
Route::post('superadmin/invoices', [A::class, 'createInvoice']);
Route::get('superadmin/invoices/{id}', [A::class, 'invoice']);
Route::get('superadmin/invoices/{id}/pix', [A::class, 'invoicePix']);
Route::get('superadmin/invoices/{id}/resend-preview', [A::class, 'resendPreview']);
Route::post('superadmin/invoices/{id}/resend', [A::class, 'resend']);
Route::post('superadmin/invoices/{id}/cancel', [A::class, 'cancelInvoice']);
Route::post('superadmin/invoices/{id}/receive-in-cash', [A::class, 'receiveInCash']);
Route::post('superadmin/invoices/{id}/undo-receive-in-cash', [A::class, 'undoReceive']);
Route::post('superadmin/invoices/{id}/refund', [A::class, 'refund']);
Route::post('superadmin/invoices/{id}/due-date', [A::class, 'dueDate']);
Route::post('superadmin/invoices/{id}/sync', [A::class, 'syncInvoice']);
Route::post('superadmin/invoices/{id}/simulate', [A::class, 'simulate']);

Route::get('superadmin/dunning', [A::class, 'dunningList']);
Route::get('superadmin/dunning/policy', [A::class, 'policy']);
Route::put('superadmin/dunning/policy', [A::class, 'savePolicy']);
Route::post('superadmin/dunning/{tenantId}/pause', [A::class, 'pause']);

Route::get('superadmin/billing/reconciliation/runs', [A::class, 'runs']);
Route::post('superadmin/billing/reconciliation/runs', [A::class, 'startRun']);
Route::get('superadmin/billing/reconciliation/items', [A::class, 'items']);
Route::post('superadmin/billing/reconciliation/items/{id}/resolve', [A::class, 'resolve']);

Route::get('superadmin/billing/webhook-events', [A::class, 'events']);
Route::get('superadmin/billing/webhook-events/{id}', [A::class, 'event']);
Route::post('superadmin/billing/webhook-events/reprocess-failed', [A::class, 'reprocessFailed']);
Route::post('superadmin/billing/webhook-events/{id}/reprocess', [A::class, 'reprocess']);
Route::get('superadmin/billing/asaas/webhook-status', [A::class, 'webhookStatus']);
Route::post('superadmin/billing/asaas/remove-backoff', [A::class, 'removeBackoff']);

Route::get('superadmin/billing/summary', [A::class, 'summary']);
Route::get('superadmin/billing/metrics', [A::class, 'metricsGet']);
Route::get('superadmin/billing/metrics/export.csv', [A::class, 'metricsCsv']);
