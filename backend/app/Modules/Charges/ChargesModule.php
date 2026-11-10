<?php

namespace App\Modules\Charges;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/**
 * Provedores de cobrança do escritório (A2): registro por conta e espelho local das cobranças.
 * Os jobs são os do `onModuleInit` de ProviderChargeMirrorService; a integração Efí fica em App\Modules\Efi.
 */
class ChargesModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $mirror = fn (): ProviderChargeMirrorService => $this->app->make(ProviderChargeMirrorService::class);
        $jobs->register('efi.charges.sync.account', static fn (array $d) => $mirror()->syncAccountById($d['tenantId'], $d['accountId'], ! empty($d['full']) ? ProviderChargeMirrorService::FULL_SYNC_DAYS : ProviderChargeMirrorService::QUICK_SYNC_DAYS));
        $jobs->cron('efi.charges.sync', '*/30 * * * *', static fn () => $mirror()->syncAll(ProviderChargeMirrorService::QUICK_SYNC_DAYS));
        $jobs->cron('efi.charges.sync.full', '0 3 * * *', static fn () => $mirror()->syncAll(ProviderChargeMirrorService::FULL_SYNC_DAYS));
    }
}
