<?php

use App\Core\Shared\CourtNames;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Juízo dos processos no formato do app: "3º Juizado Especial Cível de Cascavel/PR", "5ª Vara Cível de Cascavel/PR",
 * "Juizado Especial Cível de São Miguel do Iguaçu/PR", "1ª Vara Federal de Cascavel/PR" (`App\Core\Shared\CourtNames`,
 * espelho de packages/shared/src/court-names.ts).
 *
 * - Reescreve o juízo dos processos judiciais já cadastrados, inclusive os excluídos: courtDivision recebe o juízo escolhido
 *   e normalizado entre os três campos (courtDivision; courtBranch e courtForum, vindos das buscas, do monitoramento e da
 *   importação antiga), com a competência pela classe processual ("Juízo da 1º Juizado Especial Cível, Criminal e da
 *   Fazenda Pública de Cascavel" numa execução de título → "1º Juizado Especial Cível de Cascavel/PR") e a UF pelo número
 *   CNJ ou pelo tribunal. courtBranch e courtForum ficam vazios, como o formulário já fazia ao salvar.
 * - A data de alteração dos processos não muda: é o mesmo juízo, no formato do app.
 * - Os valores anteriores das linhas alteradas ficam no esquema arquivo_juizo (sem acesso dos papéis da aplicação); o down
 *   os restaura. Rodar de novo não muda nada.
 * - Daqui em diante, a busca, o cadastro, a edição, a importação e o monitoramento já gravam o juízo neste formato.
 */
return new class extends Migration
{
    public function up(): void
    {
        $db = DB::connection('owner');
        // Tudo ou nada: uma falha no meio não deixa parte dos processos no formato novo.
        $db->transaction(static fn () => self::normalize($db));
    }

    private static function normalize(ConnectionInterface $db): void
    {
        $db->unprepared(<<<'SQL'
            CREATE SCHEMA IF NOT EXISTS arquivo_juizo;
            REVOKE ALL ON SCHEMA arquivo_juizo FROM PUBLIC;
            COMMENT ON SCHEMA arquivo_juizo IS 'Juízo dos processos antes da normalização (11/2026). Somente leitura; o down da migration 2026_11_23_110000_normalize_court_names restaura.';
            CREATE TABLE IF NOT EXISTS arquivo_juizo."Matter" (
              id TEXT PRIMARY KEY,
              "tenantId" TEXT NOT NULL,
              "courtDivision" TEXT,
              "courtBranch" TEXT,
              "courtForum" TEXT
            );
        SQL);

        $db->table('Matter as m')
            ->leftJoin('Court as c', 'c.id', '=', 'm.courtId')
            ->where('m.type', 'LAWSUIT')
            ->where(static fn ($q) => $q->whereNotNull('m.courtDivision')->orWhereNotNull('m.courtBranch')->orWhereNotNull('m.courtForum'))
            ->select(['m.id', 'm.tenantId', 'm.courtDivision', 'm.courtBranch', 'm.courtForum', 'm.actionType', 'm.cnjNumber', 'm.instance', 'c.code as courtCode'])
            ->chunkById(500, static function ($rows) use ($db) {
                $changes = [];
                foreach ($rows as $row) {
                    $court = CourtNames::normalizeMatter([$row->courtDivision, $row->courtBranch, $row->courtForum], [
                        'actionType' => $row->actionType,
                        'cnjNumber' => $row->cnjNumber,
                        'courtCode' => $row->courtCode,
                        'instance' => $row->instance,
                    ]);
                    if ($court !== $row->courtDivision || $row->courtBranch !== null || $row->courtForum !== null) {
                        $changes[] = [$row, $court];
                    }
                }
                if ($changes === []) {
                    return;
                }
                // Só a primeira versão de cada linha entra no arquivo: rodar de novo não apaga o valor original.
                $db->table('arquivo_juizo.Matter')->insertOrIgnore(array_map(static fn (array $change) => [
                    'id' => $change[0]->id,
                    'tenantId' => $change[0]->tenantId,
                    'courtDivision' => $change[0]->courtDivision,
                    'courtBranch' => $change[0]->courtBranch,
                    'courtForum' => $change[0]->courtForum,
                ], $changes));
                foreach ($changes as [$row, $court]) {
                    $db->table('Matter')->where('id', $row->id)->update(['courtDivision' => $court, 'courtBranch' => null, 'courtForum' => null]);
                }
            }, 'm.id', 'id');
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            DO $$
            BEGIN
              IF to_regclass('arquivo_juizo."Matter"') IS NOT NULL THEN
                UPDATE "Matter" m SET "courtDivision" = b."courtDivision", "courtBranch" = b."courtBranch", "courtForum" = b."courtForum"
                FROM arquivo_juizo."Matter" b WHERE b.id = m.id;
              END IF;
            END $$;
            DROP SCHEMA IF EXISTS arquivo_juizo CASCADE;
        SQL);
    }
};
