<?php

namespace App\Core\Console;

use App\Core\Services\StorageService;
use App\Models\GlobalSetting;
use App\Models\InstallationState;
use App\Models\PlanPrice;
use App\Modules\Plans\CommercialOffer;
use Database\Seeders\GlobalSeeder;
use Illuminate\Console\Command;

/** Prepara o banco de testes (orvya_test): esquema, RLS, catálogos, instalação concluída e o bucket dos testes de arquivo. Idempotente. */
class TestDbCommand extends Command
{
    protected $signature = 'orvya:test-db {--bucket=orvya-test-files : Bucket S3 dos testes (o S3_BUCKET do phpunit.xml)}';

    protected $description = 'Prepara o banco de testes';

    public function handle(): int
    {
        if (config('database.connections.owner.database') !== 'orvya_test') {
            $this->error('Execute com DB_DATABASE=orvya_test.');

            return self::FAILURE;
        }
        $this->call('orvya:migrate');
        $this->call('orvya:rls');
        if (class_exists(GlobalSeeder::class)) {
            $this->call('db:seed', ['--class' => GlobalSeeder::class, '--database' => 'admin', '--force' => true]);
            // Um orvya_test criado com um catálogo anterior também recebe os planos atuais, que os testes usam pelo código.
            GlobalSeeder::createPlans();
        }
        InstallationState::upsertOne(['id' => 1], ['completedAt' => now()], ['completedAt' => now(), 'installTokenHash' => null], 'admin');
        GlobalSetting::upsertOne(['key' => 'signup.enabled'], ['value' => true], ['value' => true], 'admin');
        GlobalSetting::upsertOne(['key' => 'signup.trialPlanCode'], ['value' => CommercialOffer::DEFAULT_TRIAL_PLAN_CODE], ['value' => CommercialOffer::DEFAULT_TRIAL_PLAN_CODE], 'admin');
        // Campanhas com data vigente saem da base: os testes de preço não podem depender do dia em que rodam.
        PlanPrice::admin()->update(['promoValue' => null, 'promoEndsAt' => null]);
        // Os testes de anexo gravam no MinIO local: sem o bucket próprio, falham com NoSuchBucket.
        config(['orvya.s3.bucket' => (string) $this->option('bucket')]);
        app(StorageService::class)->ensureBucket();
        $this->info('orvya_test pronto');

        return self::SUCCESS;
    }
}
