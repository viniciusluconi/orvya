<?php

namespace App\Modules\Monitors;

use Illuminate\Support\Facades\DB as Database;

/**
 * Travas de concorrência do módulo, compartilhadas pela busca automática (`Search/`) e pela coleta de andamentos
 * (`Monitoring/`): a linha de uma busca ou de um monitoramento, e a cota de monitoramento do escritório.
 */
class MonitorLocks
{
    public function lockRow(string $table, string $id, string $tenantId, string $connection = 'pgsql'): void
    {
        Database::connection($connection)->select("SELECT id FROM \"$table\" WHERE id = ? AND \"tenantId\" = ? FOR UPDATE", [$id, $tenantId]);
    }

    public function advisoryLock(string $key, string $connection = 'pgsql'): void
    {
        Database::connection($connection)->statement('SELECT pg_advisory_xact_lock(hashtextextended(?,0))', [$key]);
    }
}
