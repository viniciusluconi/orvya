<?php

namespace App\Core\Console;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Refaz o título dos processos gravados antes da regra atual ("Ativo x Passivo" pelo polo da parte; migration
 * 2026_12_23_130000). Não roda sozinho: sem `--executar`, só conta. Processos na lixeira ficam como estão.
 */
class MatterTitlesCommand extends Command
{
    private const STALE = '"deletedAt" IS NULL AND "title" IS DISTINCT FROM derive_matter_title("id", "tenantId", "title")';

    protected $signature = 'orvya:titulos-de-processos {--executar : corrige de fato; sem a opção, apenas simula}';

    protected $description = 'Refaz os títulos de processos que não seguem o polo gravado nas partes';

    public function handle(): int
    {
        $db = DB::connection('admin');
        $total = $db->selectOne('SELECT count(*) AS matters, count(DISTINCT "tenantId") AS offices FROM "Matter" WHERE '.self::STALE);
        if ((int) $total->matters === 0) {
            $this->info('Nenhum título a corrigir.');

            return self::SUCCESS;
        }
        $this->line("Títulos a corrigir: {$total->matters} (escritórios: {$total->offices}).");
        if (! $this->option('executar')) {
            $this->warn('Simulação: nada foi alterado. Para corrigir: --executar.');

            return self::SUCCESS;
        }
        $done = 0;
        $after = '';
        do {
            $rows = $db->select('SELECT "id", "tenantId" FROM "Matter" WHERE '.self::STALE.' AND "id" > ? ORDER BY "id" LIMIT 500', [$after]);
            foreach ($rows as $row) {
                $db->select('SELECT refresh_matter_title(?, ?)', [$row->id, $row->tenantId]);
                $after = $row->id;
            }
            $done += count($rows);
        } while (count($rows) === 500);
        $this->info("Títulos corrigidos: $done.");

        return self::SUCCESS;
    }
}
