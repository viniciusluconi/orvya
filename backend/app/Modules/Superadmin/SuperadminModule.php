<?php

namespace App\Modules\Superadmin;

use App\Core\Database\DatabaseRuntime;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Modules\Superadmin\Libredesk\LibredeskSyncService;
use Illuminate\Queue\Events\Looping;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\ServiceProvider;

/** Jobs, crons e presença dos workers do painel Super Admin. */
class SuperadminModule extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(DatabaseRuntime::class);
    }

    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $jobs->register('tenants.export', static function (array $d) {
            if (! is_string($d['exportId'] ?? null) || ! is_string($d['__tenantId'] ?? null) || ! is_string($d['__userId'] ?? null)) {
                throw Errors::notFound('Exportação não encontrada.');
            }

            return app(TenantsAdminService::class)->runExport($d['exportId'], ['tenantId' => $d['__tenantId'], 'userId' => $d['__userId']]);
        }, JobsService::LONG);
        $jobs->cron('tenants.purge', '0 5 * * *', [TenantsAdminService::class, 'purgeDue']);
        // Também encerra exportações sem sinal: precisa rodar muito mais vezes que a expiração de arquivos.
        $jobs->cron('exports.cleanup', '*/15 * * * *', [TenantsAdminService::class, 'cleanupExports']);
        $jobs->cron('retention.purge', '45 4 * * *', static fn () => app(RetentionService::class)->purge());
        // Aviso único aos escritórios com dados de recursos descontinuados (prazo de 90 dias para a exportação).
        $jobs->cron('discontinuedArchive.notice', '20 9 * * *', static fn () => app(DiscontinuedArchiveService::class)->notifyPending());
        $jobs->register('asaas.webhook.register', static fn () => app(PlatformConfigService::class)->registerPlatformWebhook());
        $jobs->register(PlatformConfigService::STORAGE_COPY_JOB, static function (array $d, JobHandle $job) {
            app(PlatformConfigService::class)->copyStorage($job->id);
        }, JobsService::LONG);

        // Super Admins como agentes do Libredesk: logo depois de cada mudança na Equipe e numa conferência a cada 10 minutos.
        $jobs->register(LibredeskSyncService::JOB, static fn (array $d) => app(LibredeskSyncService::class)
            ->run(is_string($d['userId'] ?? null) ? $d['userId'] : null));
        $jobs->cron(LibredeskSyncService::CRON, LibredeskSyncService::CRON_PATTERN, static fn () => app(LibredeskSyncService::class)->reconcile());

        Event::listen(Looping::class, static fn () => app(DatabaseRuntime::class)->workerLoop());
    }
}
