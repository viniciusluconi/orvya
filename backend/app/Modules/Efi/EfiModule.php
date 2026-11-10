<?php

namespace App\Modules\Efi;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/** Jobs do módulo Efí (`onModuleInit` de EfiNotificationsService e EfiAccountService). */
class EfiModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $account = fn (): EfiAccountService => $this->app->make(EfiAccountService::class);
        $notifications = fn (): EfiNotificationsService => $this->app->make(EfiNotificationsService::class);
        $jobs->register('efi.notification.fetch', static fn (array $d) => $notifications()->fetch($d['tenantId'], $d['accountId'], $d['token']));
        $jobs->register('efi.statement.sync.account', static fn (array $d) => $account()->syncById($d['tenantId'], $d['accountId']));
        $jobs->cron('efi.statement.sync', '15,45 * * * *', static fn () => $account()->syncAll());
        $jobs->cron('efi.certificate.check', '0 7 * * 1', static fn () => $account()->checkCertificates());
    }
}
