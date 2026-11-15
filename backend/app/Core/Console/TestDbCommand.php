<?php

namespace App\Core\Console;

use App\Core\Services\StorageService;
use App\Models\GlobalSetting;
use App\Models\InstallationState;
use App\Models\PlanPrice;
use App\Modules\Plans\CommercialOffer;
use Database\Seeders\GlobalSeeder;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Prepara o banco de testes (orvya_test): esquema, RLS, catálogos, instalação concluída e o bucket dos testes de arquivo.
 * Idempotente. Os testes nunca apagam o que gravam (cada cenário cria dados únicos), então o banco só cresce: acima de
 * `--max-size` MB, ou com `--recreate`, ele é apagado e criado de novo antes do esquema, como o banco novo do CI.
 */
class TestDbCommand extends Command
{
    protected $signature = 'orvya:test-db
        {--bucket=orvya-test-files : Bucket S3 dos testes (o S3_BUCKET do phpunit.xml)}
        {--max-size=256 : Tamanho do orvya_test, em MB, a partir do qual ele é recriado do zero}
        {--recreate : Recria o orvya_test do zero, qualquer que seja o tamanho}';

    protected $description = 'Prepara o banco de testes';

    public function handle(): int
    {
        if (config('database.connections.owner.database') !== 'orvya_test') {
            $this->error('Execute com DB_DATABASE=orvya_test.');

            return self::FAILURE;
        }
        $this->recreateWhenOversized();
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

    /** Recria quando pedido, quando o banco não responde (tamanho desconhecido) ou quando chegou ao limite, em MB. */
    public static function shouldRecreate(?int $sizeMb, int $limitMb, bool $force): bool
    {
        return $force || $sizeMb === null || $sizeMb >= $limitMb;
    }

    /**
     * No contêiner de verificações o banco fica num tmpfs de 1 GB, junto com o WAL. Sem a recriação, a suíte passou a
     * parar no meio com "No space left on device" (53100), e depois nem o RLS era aplicado. A recriação usa o papel dono
     * do esquema, pelo banco de manutenção `postgres`; sem permissão para isso, o banco atual segue, com o aviso.
     */
    private function recreateWhenOversized(): void
    {
        $name = (string) config('database.connections.owner.database');
        $limit = max(1, (int) $this->option('max-size'));
        $size = null;
        try {
            $size = (int) round((int) DB::connection('owner')->selectOne('SELECT pg_database_size(current_database()) AS size')->size / 1048576);
        } catch (Throwable) {
            // Sem o banco: criado abaixo.
        }
        if (! self::shouldRecreate($size, $limit, (bool) $this->option('recreate'))) {
            $this->line("$name: $size MB (recriado do zero a partir de $limit MB)");

            return;
        }
        $this->warn($size === null ? "$name indisponível: criando do zero." : "$name com $size MB: recriando do zero.");
        $owner = (array) config('database.connections.owner');
        config(['database.connections.test-db-maintenance' => ['database' => 'postgres'] + $owner]);
        foreach (['pgsql', 'admin', 'owner'] as $connection) {
            DB::purge($connection);
        }
        $quote = static fn (string $identifier) => '"'.str_replace('"', '""', $identifier).'"';
        try {
            $maintenance = DB::connection('test-db-maintenance');
            $maintenance->statement('DROP DATABASE IF EXISTS '.$quote($name).' WITH (FORCE)');
            $maintenance->statement('CREATE DATABASE '.$quote($name).' OWNER '.$quote((string) $owner['username']));
        } catch (Throwable $e) {
            $this->warn("Não foi possível recriar $name: ".mb_substr($e->getMessage(), 0, 300));
        } finally {
            DB::purge('test-db-maintenance');
        }
        DB::connection('owner')->unprepared('CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS unaccent;');
    }
}
