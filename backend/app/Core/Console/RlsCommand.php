<?php

namespace App\Core\Console;

use App\Core\Database\Casts\PgArray;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/** Aplica as políticas RLS e as permissões dos papéis (database/sql/rls.sql, idempotente). */
class RlsCommand extends Command
{
    protected $signature = 'orvya:rls';

    protected $description = 'Aplica políticas RLS e permissões dos papéis de banco';

    private const CONDITIONAL_CHECKS = ['ActivityAttachment_storageKey_tenant_check', 'FinancialEntry_attachmentKeys_tenant_check'];

    public function handle(): int
    {
        $db = DB::connection('owner');
        $db->unprepared((string) file_get_contents(database_path('sql/rls.sql')));

        $present = array_column($db->select('SELECT conname FROM pg_constraint WHERE conname = ANY(?::text[])', [PgArray::literal(self::CONDITIONAL_CHECKS)]), 'conname');
        foreach (array_diff(self::CONDITIONAL_CHECKS, $present) as $name) {
            $this->warn("AVISO: restrição $name não aplicada: há linhas antigas com chave fora do escritório (ver rls.sql).");
        }
        foreach ($db->select("SELECT conname FROM pg_constraint WHERE conname = 'HearingSuggestionFeedback_alertId_tenant_fkey' AND NOT convalidated") as $row) {
            $this->warn("AVISO: {$row->conname} segue NOT VALID: há referência antiga pendente.");
        }
        $this->info('RLS aplicado');

        return self::SUCCESS;
    }
}
