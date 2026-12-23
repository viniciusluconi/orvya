<?php

use App\Modules\Superadmin\ImpersonationController as I;
use App\Modules\Superadmin\NoticesAdminController as NA;
use App\Modules\Superadmin\NoticesController as N;
use App\Modules\Superadmin\PlatformAdminController as P;
use App\Modules\Superadmin\System\CliController as Cli;
use App\Modules\Superadmin\System\SystemController as S;
use App\Modules\Superadmin\TenantsAdminController as T;
use App\Modules\Superadmin\UsersAdminController as U;
use Illuminate\Support\Facades\Route;

Route::prefix('superadmin')->group(function () {
    Route::get('tenants', [T::class, 'list']);
    Route::get('accounts/stats', [T::class, 'stats']);
    Route::post('tenants/bulk', [T::class, 'bulk']);
    Route::get('tenants/export.csv', [T::class, 'csv']);
    Route::post('tenants', [T::class, 'create']);
    Route::get('tenants/{id}', [T::class, 'detail']);
    Route::patch('tenants/{id}', [T::class, 'update']);
    Route::post('tenants/{id}/impersonate', [T::class, 'impersonate']);
    Route::post('tenants/{id}/suspend', [T::class, 'suspend']);
    Route::post('tenants/{id}/reactivate', [T::class, 'reactivate']);
    Route::post('tenants/{id}/trial-end', [T::class, 'endTrial']);
    Route::post('tenants/{id}/trial-extension', [T::class, 'trial']);
    Route::put('tenants/{id}/limits', [T::class, 'limits']);
    Route::post('tenants/{id}/change-plan/preview', [T::class, 'previewChangePlan']);
    Route::post('tenants/{id}/change-plan', [T::class, 'changePlan']);
    Route::post('tenants/{id}/cancel', [T::class, 'cancel']);
    Route::post('tenants/{id}/transfer-ownership', [T::class, 'transfer']);
    Route::post('tenants/{id}/sessions/revoke', [T::class, 'revoke']);
    Route::get('tenants/{id}/members', [T::class, 'members']);
    Route::post('tenants/{id}/members', [T::class, 'addMember']);
    Route::patch('tenants/{id}/members/{membershipId}', [T::class, 'updateMember']);
    Route::post('tenants/{id}/members/{membershipId}/resend-invite', [T::class, 'resend']);
    Route::get('tenants/{id}/audit', [T::class, 'audit']);
    Route::get('tenants/{id}/audit/{auditId}', [T::class, 'auditDetail']);
    Route::get('tenants/{id}/invoices', [T::class, 'invoices']);
    Route::get('tenants/{id}/integrations', [T::class, 'integrations']);
    Route::post('tenants/{id}/exports', [T::class, 'requestExport']);
    Route::get('tenants/{id}/exports', [T::class, 'exports']);
    Route::get('exports/{exportId}/download', [T::class, 'download']);
    Route::delete('tenants/{id}', [T::class, 'remove']);
    Route::post('tenants/{id}/restore', [T::class, 'restore']);

    Route::post('impersonation/end', [I::class, 'end']);

    Route::get('users', [U::class, 'list']);
    Route::post('users/bulk', [U::class, 'bulk']);
    Route::get('users/export.csv', [U::class, 'csv']);
    Route::get('users/{id}', [U::class, 'detail']);
    Route::get('users/{id}/audit', [U::class, 'audit']);
    Route::patch('users/{id}', [U::class, 'update']);
    Route::delete('users/{id}', [U::class, 'removeUser']);
    Route::post('users/{id}/password-reset', [U::class, 'reset']);
    Route::post('users/{id}/sessions/revoke', [U::class, 'revoke']);
    Route::post('users/{id}/unlock', [U::class, 'unlock']);
    // Diagnóstico dos aparelhos (push do app do iPhone e do Android) na ficha do usuário.
    Route::get('users/{id}/devices', [U::class, 'devices']);
    Route::post('users/{id}/devices/test', [U::class, 'testDevices']);
    Route::delete('users/{id}/devices/{deviceId}', [U::class, 'removeDevice']);
    Route::get('admins', [U::class, 'admins']);
    Route::get('admins/lookup', [U::class, 'lookup']);
    Route::post('admins', [U::class, 'grant']);
    Route::patch('admins/{userId}', [U::class, 'setRole']);
    Route::delete('admins/{userId}', [U::class, 'revokeRole']);
    Route::get('libredesk', [U::class, 'libredeskOptions']);
    Route::put('admins/{userId}/libredesk', [U::class, 'setLibredesk']);
    Route::put('admins/{userId}/cli', [U::class, 'setCli']);

    Route::get('options/evaluation-policy', [P::class, 'evaluationPolicy']);
    Route::get('options/plans', [P::class, 'planOptions']);
    Route::get('options/tenants', [P::class, 'tenantOptions']);
    Route::get('options/users', [P::class, 'userOptions']);
    Route::get('options/billing-mode', [P::class, 'billingMode']);
    Route::get('dashboard', [P::class, 'dashboard']);
    Route::get('search', [P::class, 'search']);
    Route::get('settings', [P::class, 'settings']);
    Route::put('settings/{key}', [P::class, 'putSetting']);
    Route::get('integrations', [P::class, 'integrations']);
    Route::get('integrations/overview', [P::class, 'integrationsOverview']);
    Route::put('integrations/google/enabled', [P::class, 'googleEnabled']);
    Route::put('integrations/asaas', [P::class, 'saveAsaas']);
    Route::delete('integrations/asaas', [P::class, 'removeAsaas']);
    Route::post('integrations/asaas/test', [P::class, 'testAsaas']);
    Route::post('integrations/asaas/webhook', [P::class, 'registerWebhook']);
    Route::get('integrations/charges/tenants', [P::class, 'tenantChargeAccounts']);
    Route::put('integrations/smtp', [P::class, 'smtp']);
    Route::post('integrations/smtp/test', [P::class, 'smtpTest']);
    Route::put('integrations/odsign', [P::class, 'saveOdsign']);
    Route::delete('integrations/odsign', [P::class, 'removeOdsign']);
    Route::post('integrations/odsign/test', [P::class, 'testOdsign']);
    Route::put('integrations/google', [P::class, 'saveGoogle']);
    Route::delete('integrations/google', [P::class, 'removeGoogle']);
    Route::post('integrations/google/test', [P::class, 'testGoogle']);
    Route::put('integrations/storage', [P::class, 'saveStorage']);
    Route::delete('integrations/storage', [P::class, 'removeStorage']);
    Route::post('integrations/storage/copy', [P::class, 'copyStorage']);
    Route::post('integrations/storage/test', [P::class, 'storageTest']);
    Route::get('limits', [P::class, 'limits']);
    Route::get('audit-logs', [P::class, 'auditLogs']);
    Route::get('audit-logs/stats', [P::class, 'auditStats']);
    Route::get('audit-logs/export.csv', [P::class, 'auditCsv']);
    Route::get('audit-logs/{id}', [P::class, 'auditLog']);
    // Tarefas com falha: reenfileiradas a partir das pendências do Painel.
    Route::post('system/queues/{name}/retry-failed', [P::class, 'retry']);
    // Sistema no Painel (área Operação): uso do servidor, ações, erros, troca de versão e detalhes da VPS.
    Route::get('system', [S::class, 'panel']);
    Route::get('system/resources', [S::class, 'resources']);
    Route::post('system/actions/{action}', [S::class, 'action']);
    Route::delete('system/errors', [S::class, 'clearErrors']);
    Route::post('system/releases', [S::class, 'release']);
    Route::get('system/releases/status', [S::class, 'releaseStatus']);
    Route::put('system/releases/notes', [S::class, 'saveReleaseNotes']);
    Route::get('system/releases/notes/{id}', [S::class, 'releaseNotesTask']);
    Route::post('system/releases/{id}/cancel', [S::class, 'cancelRelease']);
    Route::get('system/vps', [S::class, 'vps']);
    Route::post('system/vps/hostname', [S::class, 'hostname']);
    Route::post('system/vps/dns', [S::class, 'dns']);
    // CLI (docs/modulos/cli.md): situação e ingresso para a página, e os pedidos assinados do serviço do host.
    Route::get('cli', [Cli::class, 'show']);
    Route::post('cli/ticket', [Cli::class, 'ticket']);
    Route::post('cli/event', [Cli::class, 'event']);
    // E-mails da plataforma, na integração de e-mail.
    Route::get('integrations/smtp/messages', [P::class, 'mail']);
    Route::post('integrations/smtp/messages/{id}/retry', [P::class, 'retryMail']);

    Route::get('notices', [NA::class, 'list']);
    Route::get('notices/blog', [NA::class, 'blog']);
    Route::get('notices/blog/article', [NA::class, 'blogArticle']);
    Route::post('notices', [NA::class, 'create']);
    Route::put('notices/{id}', [NA::class, 'update']);
    Route::delete('notices/{id}', [NA::class, 'remove']);
});

Route::get('notices', [N::class, 'active']);
Route::get('notices/cards', [N::class, 'cards']);
Route::post('notices/{id}/dismiss', [N::class, 'dismiss']);
