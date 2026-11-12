<?php

use App\Core\Shared\Matters;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Partes do processo com polo explícito e processo com equipe responsável.
 *
 * - "MatterParty"."pole" (ACTIVE | PASSIVE | THIRD): o cadastro separa as partes em polo ativo e polo passivo, sem
 *   distinguir clientes dos demais envolvidos; a busca no tribunal também traz terceiros. Os registros existentes
 *   recebem o polo pela qualificação (pares Autor/Réu etc., como `Matters::matterPartyPole`); qualificações sem polo
 *   conhecido ficam nulas e a tela usa a mesma inferência.
 * - "Matter"."responsibleTeamId": o responsável pode ser um usuário ou uma equipe, exatamente um dos dois, como nas
 *   atividades. A equipe não pode ser excluída enquanto responder por processos (RESTRICT; ver TeamsService).
 */
return new class extends Migration
{
    public function up(): void
    {
        $db = DB::connection('owner');
        $db->unprepared(<<<'SQL'
            DO $$ BEGIN
              CREATE TYPE "MatterPartyPole" AS ENUM ('ACTIVE', 'PASSIVE', 'THIRD');
            EXCEPTION WHEN duplicate_object THEN NULL;
            END $$;
            ALTER TABLE "MatterParty" ADD COLUMN IF NOT EXISTS "pole" "MatterPartyPole";

            ALTER TABLE "Matter" ALTER COLUMN "responsibleId" DROP NOT NULL;
            ALTER TABLE "Matter" ADD COLUMN IF NOT EXISTS "responsibleTeamId" TEXT;
            DO $$ BEGIN
              ALTER TABLE "Matter" ADD CONSTRAINT "Matter_responsible_one_check"
                CHECK (("responsibleId" IS NULL) <> ("responsibleTeamId" IS NULL));
            EXCEPTION WHEN duplicate_object THEN NULL;
            END $$;
            DO $$ BEGIN
              ALTER TABLE "Matter" ADD CONSTRAINT "Matter_responsibleTeamId_fkey" FOREIGN KEY ("responsibleTeamId")
                REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
            EXCEPTION WHEN duplicate_object THEN NULL;
            END $$;
            CREATE INDEX IF NOT EXISTS "Matter_tenantId_responsibleTeamId_status_idx" ON "Matter"("tenantId", "responsibleTeamId", "status");
        SQL);
        // Polo dos registros existentes: uma atualização por qualificação com polo conhecido.
        foreach ($db->table('StakeholderRole')->get(['id', 'name']) as $role) {
            $pole = Matters::matterPartyPole($role->name);
            if ($pole !== null) {
                $db->table('MatterParty')->where('roleId', $role->id)->whereNull('pole')->update(['pole' => $pole]);
            }
        }
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            -- Processos de equipe voltam para quem os criou antes de a coluna sair.
            UPDATE "Matter" SET "responsibleId" = "createdById", "responsibleTeamId" = NULL WHERE "responsibleTeamId" IS NOT NULL;
            DROP INDEX IF EXISTS "Matter_tenantId_responsibleTeamId_status_idx";
            ALTER TABLE "Matter" DROP CONSTRAINT IF EXISTS "Matter_responsibleTeamId_fkey";
            ALTER TABLE "Matter" DROP CONSTRAINT IF EXISTS "Matter_responsible_one_check";
            ALTER TABLE "Matter" DROP COLUMN IF EXISTS "responsibleTeamId";
            ALTER TABLE "Matter" ALTER COLUMN "responsibleId" SET NOT NULL;
            ALTER TABLE "MatterParty" DROP COLUMN IF EXISTS "pole";
            DROP TYPE IF EXISTS "MatterPartyPole";
        SQL);
    }
};
