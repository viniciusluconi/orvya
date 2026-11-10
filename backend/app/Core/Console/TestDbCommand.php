<?php

namespace App\Core\Console;

use App\Models\GlobalSetting;
use App\Models\InstallationState;
use App\Models\PlanPrice;
use Illuminate\Console\Command;

/** Prepara o banco de testes (orvya_test): esquema, RLS, catálogos e instalação concluída. Idempotente. */
class TestDbCommand extends Command
{
    protected $signature = 'orvya:test-db';

    protected $description = 'Prepara o banco de testes';

    public function handle(): int
    {
        if (config('database.connections.owner.database') !== 'orvya_test') {
            $this->error('Execute com DB_DATABASE=orvya_test.');

            return self::FAILURE;
        }
        $this->call('orvya:migrate');
        $this->call('orvya:rls');
        if (class_exists(\Database\Seeders\GlobalSeeder::class)) {
            $this->call('db:seed', ['--class' => \Database\Seeders\GlobalSeeder::class, '--database' => 'admin', '--force' => true]);
        }
        InstallationState::upsertOne(['id' => 1], ['completedAt' => now()], ['completedAt' => now(), 'installTokenHash' => null], 'admin');
        GlobalSetting::upsertOne(['key' => 'signup.enabled'], ['value' => true], ['value' => true], 'admin');
        // Campanhas com data vigente saem da base: os testes de preço não podem depender do dia em que rodam.
        PlanPrice::admin()->update(['promoValue' => null, 'promoEndsAt' => null]);
        $this->info('orvya_test pronto');

        return self::SUCCESS;
    }
}
