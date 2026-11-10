<?php

namespace App\Core\Console;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Aplica o esquema: o SQL original (database/sql/migrations, sem alterações) e depois as migrations Laravel novas.
 * O registro em _prisma_migrations mantém a compatibilidade com bancos que já vieram da aplicação anterior.
 */
class MigrateCommand extends Command
{
    protected $signature = 'orvya:migrate';

    protected $description = 'Aplica as migrations SQL do esquema Orvya e as migrations Laravel';

    public function handle(): int
    {
        $db = DB::connection('owner');
        $db->unprepared(<<<'SQL'
            CREATE TABLE IF NOT EXISTS "_prisma_migrations" (
                id VARCHAR(36) PRIMARY KEY NOT NULL,
                checksum VARCHAR(64) NOT NULL,
                finished_at TIMESTAMPTZ,
                migration_name VARCHAR(255) NOT NULL,
                logs TEXT,
                rolled_back_at TIMESTAMPTZ,
                started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                applied_steps_count INTEGER NOT NULL DEFAULT 0
            )
        SQL);

        $applied = $db->table('_prisma_migrations')->whereNotNull('finished_at')->whereNull('rolled_back_at')->pluck('migration_name')->all();
        $directories = glob(database_path('sql/migrations/*'), GLOB_ONLYDIR) ?: [];
        sort($directories);
        $count = 0;
        foreach ($directories as $directory) {
            $name = basename($directory);
            if (in_array($name, $applied, true)) {
                continue;
            }
            $sql = (string) file_get_contents($directory.'/migration.sql');
            $id = (string) Str::uuid();
            $db->table('_prisma_migrations')->insert(['id' => $id, 'checksum' => hash('sha256', $sql), 'migration_name' => $name]);
            $db->unprepared($sql);
            $db->table('_prisma_migrations')->where('id', $id)->update(['finished_at' => now(), 'applied_steps_count' => 1]);
            $count++;
        }
        $this->info("Migrations SQL aplicadas: $count");

        return $this->call('migrate', ['--database' => 'owner', '--force' => true]);
    }
}
