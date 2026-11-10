<?php

namespace App\Modules\Signatures;

use App\Core\Jobs\JobsService;
use Illuminate\Support\ServiceProvider;

/** Jobs e cron da assinatura digital (signatures.module.ts e construtores dos serviços). */
class SignaturesModule extends ServiceProvider
{
    public function boot(): void
    {
        $jobs = $this->app->make(JobsService::class);
        $jobs->register('signature.invite', [SignaturesService::class, 'inviteJob']);
        $jobs->register('signature.seal', [SignatureSealService::class, 'sealJob']);
        $jobs->cron('signature.maintenance', '* * * * *', [SignatureSealService::class, 'maintenance']);
    }
}
