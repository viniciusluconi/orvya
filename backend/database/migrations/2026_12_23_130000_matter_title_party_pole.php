<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Título do processo ("Ativo x Passivo") pelo polo gravado na parte; a qualificação só decide quando a parte não tem polo.
 * `matter_party_pole` passa a reconhecer os femininos e as qualificações fora dos pares padrão (Matters::OTHER_*_ROLES).
 *
 * Fica nas migrations Laravel porque a coluna "MatterParty"."pole" nasce na 2026_11_13_100000, depois do SQL original. Os
 * títulos já gravados não mudam aqui: `orvya:titulos-de-processos` mostra quantos estão desatualizados e os corrige.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE OR REPLACE FUNCTION matter_party_pole(role_name TEXT) RETURNS TEXT
            LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
              SELECT CASE
                WHEN translate(lower(btrim(role_name)), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') = ANY (ARRAY[
                  'autor', 'acusante', 'adotante', 'agravante', 'apelante', 'comunicante', 'corrigente', 'embargante',
                  'excipiente', 'exequente', 'expropriante', 'impetrante', 'impugnante', 'interpelante', 'inventariante',
                  'noticiante', 'notificante', 'nunciante', 'ofendido', 'opoente', 'reclamante', 'recorrente', 'representante',
                  'requerente', 'suscitante', 'autora', 'ofendida', 'querelante', 'denunciante', 'demandante', 'promovente',
                  'postulante', 'arrestante', 'alimentando', 'alimentanda', 'credor', 'credora', 'polo ativo'
                ]) THEN 'ACTIVE'
                WHEN translate(lower(btrim(role_name)), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') = ANY (ARRAY[
                  'reu', 'acusado', 'adotado', 'agravado', 'apelado', 'comunicado', 'corrigido', 'embargado', 'excepto',
                  'executado', 'expropriado', 'impetrado', 'impugnado', 'interpelado', 'inventariado', 'noticiado', 'notificado',
                  'nunciado', 'ofensor', 'oposto', 'reclamado', 'recorrido', 'representado', 'requerido', 'suscitado', 're',
                  'acusada', 'adotada', 'agravada', 'apelada', 'comunicada', 'corrigida', 'embargada', 'excepta', 'executada',
                  'expropriada', 'impetrada', 'impugnada', 'interpelada', 'inventariada', 'noticiada', 'notificada', 'nunciada',
                  'ofensora', 'oposta', 'reclamada', 'recorrida', 'representada', 'requerida', 'suscitada', 'querelado',
                  'querelada', 'denunciado', 'denunciada', 'demandado', 'demandada', 'promovido', 'promovida', 'arrestado',
                  'arrestada', 'alimentante', 'devedor', 'devedora', 'autoridade coatora', 'polo passivo'
                ]) THEN 'PASSIVE'
                ELSE NULL
              END;
            $$;

            CREATE OR REPLACE FUNCTION derive_matter_title(matter_id TEXT, matter_tenant_id TEXT, fallback TEXT) RETURNS TEXT
            LANGUAGE sql VOLATILE AS $$
              WITH named AS (
                SELECT p."id", btrim(c."name") AS name, coalesce(p."pole"::text, matter_party_pole(r."name")) AS pole
                FROM "MatterParty" p
                JOIN "Contact" c ON c."id" = p."contactId" AND c."tenantId" = p."tenantId"
                LEFT JOIN "StakeholderRole" r ON r."id" = p."roleId" AND (r."tenantId" IS NULL OR r."tenantId" = p."tenantId")
                WHERE p."matterId" = matter_id AND p."tenantId" = matter_tenant_id AND btrim(c."name") <> ''
              ), poles AS (
                SELECT array_agg(name ORDER BY "id") FILTER (WHERE pole = 'ACTIVE') AS active,
                  array_agg(name ORDER BY "id") FILTER (WHERE pole = 'PASSIVE') AS passive,
                  array_agg(name ORDER BY "id") AS all_names
                FROM named
              )
              SELECT coalesce(nullif(concat_ws(' x ', matter_pole_title(active), matter_pole_title(passive)), ''),
                matter_pole_title(all_names), nullif(btrim(fallback), ''), 'Processo sem partes')
              FROM poles;
            $$;
        SQL);
    }

    public function down(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            CREATE OR REPLACE FUNCTION derive_matter_title(matter_id TEXT, matter_tenant_id TEXT, fallback TEXT) RETURNS TEXT
            LANGUAGE sql VOLATILE AS $$
              WITH named AS (
                SELECT p."id", btrim(c."name") AS name, matter_party_pole(r."name") AS pole
                FROM "MatterParty" p
                JOIN "Contact" c ON c."id" = p."contactId" AND c."tenantId" = p."tenantId"
                LEFT JOIN "StakeholderRole" r ON r."id" = p."roleId" AND (r."tenantId" IS NULL OR r."tenantId" = p."tenantId")
                WHERE p."matterId" = matter_id AND p."tenantId" = matter_tenant_id AND btrim(c."name") <> ''
              ), poles AS (
                SELECT array_agg(name ORDER BY "id") FILTER (WHERE pole = 'ACTIVE') AS active,
                  array_agg(name ORDER BY "id") FILTER (WHERE pole = 'PASSIVE') AS passive,
                  array_agg(name ORDER BY "id") AS all_names
                FROM named
              )
              SELECT coalesce(nullif(concat_ws(' x ', matter_pole_title(active), matter_pole_title(passive)), ''),
                matter_pole_title(all_names), nullif(btrim(fallback), ''), 'Processo sem partes')
              FROM poles;
            $$;

            CREATE OR REPLACE FUNCTION matter_party_pole(role_name TEXT) RETURNS TEXT
            LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
              SELECT CASE
                WHEN translate(lower(btrim(role_name)), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') = ANY (ARRAY[
                  'autor', 'acusante', 'adotante', 'agravante', 'apelante', 'comunicante', 'corrigente', 'embargante',
                  'excipiente', 'exequente', 'expropriante', 'impetrante', 'impugnante', 'interpelante', 'inventariante',
                  'noticiante', 'notificante', 'nunciante', 'ofendido', 'opoente', 'reclamante', 'recorrente',
                  'representante', 'requerente', 'suscitante', 'autora', 'polo ativo'
                ]) THEN 'ACTIVE'
                WHEN translate(lower(btrim(role_name)), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc') = ANY (ARRAY[
                  'reu', 'acusado', 'adotado', 'agravado', 'apelado', 'comunicado', 'corrigido', 'embargado',
                  'excepto', 'executado', 'expropriado', 'impetrado', 'impugnado', 'interpelado', 'inventariado',
                  'noticiado', 'notificado', 'nunciado', 'ofensor', 'oposto', 'reclamado', 'recorrido',
                  'representado', 'requerido', 'suscitado', 're', 'requerida', 'reclamada', 'executada', 'impetrada',
                  'recorrida', 'apelada', 'agravada', 'polo passivo'
                ]) THEN 'PASSIVE'
                ELSE NULL
              END;
            $$;
        SQL);
    }
};
