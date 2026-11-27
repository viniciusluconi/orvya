<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Sigla dos tribunais no formato do app (App\Core\Shared\CourtCodes): os numerados por região levam hífen ("TRF4" →
 * "TRF-4", "TRT9" → "TRT-9"). Os processos apontam para o tribunal pelo id, então basta o catálogo; os resultados dos
 * monitoramentos guardam a sigla no JSON e também são ajustados.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            UPDATE "Court" SET "code" = regexp_replace("code", '^(TRF|TRT)0*([1-9][0-9]?)$', '\1-\2')
            WHERE "code" ~ '^(TRF|TRT)[0-9]{1,2}$';

            UPDATE "LawsuitMonitor" m SET "result" = (
                SELECT jsonb_agg(CASE
                    WHEN jsonb_typeof(e) = 'object' AND e->>'courtCode' ~ '^(TRF|TRT)[0-9]{1,2}$'
                        THEN jsonb_set(e, '{courtCode}', to_jsonb(regexp_replace(e->>'courtCode', '^(TRF|TRT)0*([1-9][0-9]?)$', '\1-\2')))
                    ELSE e END ORDER BY i)
                FROM jsonb_array_elements(m."result") WITH ORDINALITY AS t(e, i)
            )
            WHERE jsonb_typeof(m."result") = 'array' AND m."result"::text ~ '"courtCode": ?"TR[FT][0-9]';

            UPDATE "LawsuitMonitor"
            SET "result" = jsonb_set("result", '{courtCode}', to_jsonb(regexp_replace("result"->>'courtCode', '^(TRF|TRT)0*([1-9][0-9]?)$', '\1-\2')))
            WHERE jsonb_typeof("result") = 'object' AND "result"->>'courtCode' ~ '^(TRF|TRT)[0-9]{1,2}$';
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            UPDATE "Court" SET "code" = replace("code", '-', '') WHERE "code" ~ '^(TRF|TRT)-[0-9]{1,2}$';
        SQL);
    }
};
