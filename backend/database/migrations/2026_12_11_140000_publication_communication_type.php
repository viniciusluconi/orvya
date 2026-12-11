<?php

use Illuminate\Support\Facades\DB;
use Illuminate\Database\Migrations\Migration;

/**
 * Tipo da comunicação da publicação ("Intimação", "Citação", "Edital"…), como o DJEN informa (`tipoComunicacao`), para
 * as abas Intimação e Publicação da lista.
 *
 * - "Publication" ganha `communicationType`, gravado pela captura do DJEN a partir desta versão.
 * - As que já existem não têm o tipo (a captura o descartava e não há como reler cada item no DJEN): ficam como
 *   "Intimação" as que o texto indica como intimação ("intimação", "intimado(s)", "intime-se", "intimem-se") e, as
 *   demais, sem tipo, na aba Publicação. As excluídas do aplicativo (texto apagado) ficam de fora.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "Publication" ADD COLUMN IF NOT EXISTS "communicationType" TEXT;

            UPDATE "Publication"
               SET "communicationType" = 'Intimação'
             WHERE "communicationType" IS NULL
               AND "status" <> 'EXCLUDED'
               AND "content" ~* '\m(intima(ç|c)(ã|a)o|intimad[oa]s?|intime-se|intimem-se)';
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "Publication" DROP COLUMN IF EXISTS "communicationType";
        SQL);
    }
};
