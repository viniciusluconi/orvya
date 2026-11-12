<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Caixa dos nomes: a primeira letra de cada palavra maiúscula e as partículas ("de", "da", "dos", "e", "a", "por"...)
 * minúsculas.
 * Vale para toda gravação (backend, engine ou SQL direto) por triggers, e corrige os registros existentes.
 *
 * - `name_case(text)` só troca a caixa das letras; espaços, pontuação e acentos ficam como estão, então buscas e
 *   comparações sem caixa (ilike, lower) continuam iguais. Aplicar de novo não muda nada.
 * - Texto todo em maiúsculas (padrão dos tribunais) vira "Primeira Letra"; palavras em minúsculas também. Em texto já
 *   escrito com caixa mista, as siglas digitadas (BTG, OAB) e grafias próprias (McDonald's, iFood) são preservadas.
 * - Sempre maiúsculas: iniciais (M. E.), siglas conhecidas (ME, EPP, INSS, OAB...), algarismos romanos (II, XV) e a UF
 *   depois de "/" ou "-" (Cascavel/PR). Palavras junto de números ficam como estão (1ª, TRT9, BR-277, 12-A).
 * - Campos: nomes do contato (nome, apelido, empresa, pessoa de contato, pais, naturalidade), juízo e classificação do
 *   processo (ação, assunto, foro, vara, divisão), nome e apelido do usuário e o nome do convite. O título do processo
 *   segue os nomes das partes pelo trigger matter_derive_title.
 * - Os valores anteriores ficam no esquema arquivo_caixa_nomes (sem acesso dos papéis da aplicação); o down restaura.
 *
 * Espelho para exibição de dados ainda não gravados: packages/shared/src/name-case.ts.
 */
return new class extends Migration
{
    public function up(): void
    {
        $db = DB::connection('owner');

        $db->unprepared(<<<'SQL'
            CREATE OR REPLACE FUNCTION name_case(value TEXT) RETURNS TEXT
            LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE AS $fn$
            DECLARE
              particles CONSTANT TEXT[] := ARRAY['a', 'à', 'ao', 'aos', 'após', 'as', 'às', 'até', 'com', 'contra', 'da', 'das',
                'de', 'del', 'della', 'di', 'do', 'dos', 'du', 'e', 'em', 'entre', 'na', 'nas', 'no', 'nos', 'num', 'numa', 'o',
                'os', 'ou', 'para', 'pela', 'pelas', 'pelo', 'pelos', 'perante', 'por', 'sem', 'sob', 'sobre', 'van', 'von', 'x',
                'y'];
              -- Letras soltas que também são partícula: em texto de caixa mista, maiúscula digitada é inicial ou rótulo (Cliente A).
              soft CONSTANT TEXT[] := ARRAY['a', 'o', 'x', 'y'];
              acronyms CONSTANT TEXT[] := ARRAY['ME', 'EPP', 'MEI', 'EIRELI', 'SA', 'INSS', 'OAB', 'CPF', 'CNPJ', 'CEP', 'CNH',
                'CTPS', 'RG', 'FGTS', 'PIS', 'PASEP', 'SUS', 'IPTU', 'IPVA', 'ICMS', 'ISS', 'ISSQN', 'IRPF', 'IRPJ', 'CSLL',
                'COFINS', 'DPVAT', 'DETRAN', 'DNIT', 'IBAMA', 'INCRA', 'FUNAI', 'ANATEL', 'ANEEL', 'ANVISA', 'ANAC', 'ANTT',
                'BACEN', 'BNDES', 'CEF', 'CEJUSC', 'JEC', 'JECC', 'JEF', 'JECRIM', 'STF', 'STJ', 'TST', 'TSE', 'STM', 'TRF',
                'TRT', 'TRE', 'TJ', 'MP', 'MPF', 'MPT', 'MPE', 'DPU', 'DPE', 'PGFN', 'PGE', 'PGM', 'AGU', 'SEFAZ', 'PROCON',
                'SPC', 'SESI', 'SENAI', 'SESC', 'SENAC', 'SEBRAE', 'CREA', 'CRM', 'CRO', 'CRC', 'EUA', 'ONG', 'IRRF'];
              romans CONSTANT TEXT[] := ARRAY['II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII', 'XIII', 'XIV', 'XV',
                'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI', 'XXII', 'XXIII', 'XXIV', 'XXV'];
              ufs CONSTANT TEXT[] := ARRAY['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
                'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
              parts TEXT[];
              total INT;
              last_word INT;
              word TEXT;
              low TEXT;
              up TEXT;
              prev_chunk TEXT;
              next_chunk TEXT;
              significant INT := 0;
              shouting INT := 0;
              caps BOOLEAN;
              starts BOOLEAN;
              plain BOOLEAN;
              result TEXT := '';
            BEGIN
              IF value IS NULL OR value !~ '[A-Za-zÀ-ÖØ-öø-ɏ]' THEN
                RETURN value;
              END IF;
              SELECT array_agg(m[1] ORDER BY n) INTO parts
                FROM regexp_matches(value, '([A-Za-zÀ-ÖØ-öø-ɏ]+|[^A-Za-zÀ-ÖØ-öø-ɏ]+)', 'g') WITH ORDINALITY AS r(m, n);
              total := cardinality(parts);
              last_word := CASE WHEN parts[total] ~ '^[A-Za-zÀ-ÖØ-öø-ɏ]' THEN total ELSE total - 1 END;

              -- Texto "gritado": mais da metade das palavras (2+ letras, sem partículas e longe de números) em maiúsculas.
              FOR i IN 1..total LOOP
                word := parts[i];
                CONTINUE WHEN word !~ '^[A-Za-zÀ-ÖØ-öø-ɏ]' OR char_length(word) < 2 OR lower(word) = ANY (particles)
                  OR (i > 1 AND parts[i - 1] ~ '[0-9][-./]?$') OR (i < total AND parts[i + 1] ~ '^[-./]?[0-9]');
                significant := significant + 1;
                IF word = upper(word) THEN
                  shouting := shouting + 1;
                END IF;
              END LOOP;
              caps := shouting * 2 > significant;

              FOR i IN 1..total LOOP
                word := parts[i];
                IF word !~ '^[A-Za-zÀ-ÖØ-öø-ɏ]' THEN
                  result := result || word;
                  CONTINUE;
                END IF;
                prev_chunk := CASE WHEN i > 1 THEN parts[i - 1] ELSE '' END;
                next_chunk := CASE WHEN i < total THEN parts[i + 1] ELSE '' END;
                low := lower(word);
                up := upper(word);
                plain := word = up OR word = low;
                -- Início de trecho: começo do texto, depois de ( [ / ; : | ou de travessão com espaço, e depois do "x" das partes.
                starts := i = 1 OR (i = 2 AND prev_chunk !~ '[^[:space:][:punct:]]')
                  OR rtrim(prev_chunk) ~ '[(\[/;:|]$' OR prev_chunk ~ '[[:space:]][-–—][[:space:]]*$'
                  OR (i > 2 AND lower(parts[i - 2]) = 'x' AND prev_chunk ~ '^[[:space:]]+$' AND (i = 3 OR parts[i - 3] ~ '[[:space:]]$'));
                IF prev_chunk ~ '[0-9][-./]?$' OR next_chunk ~ '^[-./]?[0-9]' THEN
                  -- Códigos: 1ª, TRT9, BR-277, 12-A.
                  result := result || word;
                ELSIF char_length(word) = 1 AND prev_chunk ~ '[''’]$' THEN
                  -- "'s" de Bob's, McDonald's.
                  result := result || low;
                ELSIF char_length(word) = 1 AND next_chunk ~ '^[.]' THEN
                  -- Inicial abreviada (M. E. de Cristo), mesmo quando a letra também é partícula.
                  result := result || up;
                ELSIF low = ANY (particles) AND (starts OR i < last_word) AND (word = low OR caps OR NOT (low = ANY (soft))) THEN
                  -- Partícula no meio do texto fica minúscula; no início de um trecho, com a primeira maiúscula.
                  -- A última palavra não é partícula (Empresa X).
                  result := result || CASE WHEN starts THEN upper(left(low, 1)) || substr(low, 2) ELSE low END;
                ELSIF plain AND up = ANY (ufs) AND rtrim(prev_chunk) ~ '[/–—-]$' THEN
                  result := result || up;
                ELSIF plain AND (up = ANY (acronyms) OR up = ANY (romans)
                  OR up ~ '^(TJ|TRE|MP|DPE|PGE|SEFAZ|DETRAN)(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$') THEN
                  result := result || up;
                ELSIF char_length(word) = 1 THEN
                  result := result || up;
                ELSIF word = up THEN
                  result := result || CASE WHEN caps THEN left(word, 1) || lower(substr(word, 2)) ELSE word END;
                ELSIF word = low THEN
                  result := result || upper(left(word, 1)) || substr(word, 2);
                ELSE
                  result := result || word;
                END IF;
              END LOOP;
              RETURN result;
            END;
            $fn$;

            CREATE OR REPLACE FUNCTION contact_name_case() RETURNS TRIGGER LANGUAGE plpgsql AS $$
            BEGIN
              NEW."name" := name_case(NEW."name");
              NEW."nickname" := name_case(NEW."nickname");
              NEW."company" := name_case(NEW."company");
              NEW."contactPerson" := name_case(NEW."contactPerson");
              NEW."fatherName" := name_case(NEW."fatherName");
              NEW."motherName" := name_case(NEW."motherName");
              NEW."birthplaceCity" := name_case(NEW."birthplaceCity");
              RETURN NEW;
            END;
            $$;
            CREATE TRIGGER contact_name_case BEFORE INSERT OR UPDATE OF "name", "nickname", "company", "contactPerson",
              "fatherName", "motherName", "birthplaceCity" ON "Contact"
              FOR EACH ROW EXECUTE FUNCTION contact_name_case();

            CREATE OR REPLACE FUNCTION matter_name_case() RETURNS TRIGGER LANGUAGE plpgsql AS $$
            BEGIN
              NEW."actionType" := name_case(NEW."actionType");
              NEW."subject" := name_case(NEW."subject");
              NEW."courtForum" := name_case(NEW."courtForum");
              NEW."courtBranch" := name_case(NEW."courtBranch");
              NEW."courtDivision" := name_case(NEW."courtDivision");
              RETURN NEW;
            END;
            $$;
            CREATE TRIGGER matter_name_case BEFORE INSERT OR UPDATE OF "actionType", "subject", "courtForum", "courtBranch",
              "courtDivision" ON "Matter"
              FOR EACH ROW EXECUTE FUNCTION matter_name_case();

            CREATE OR REPLACE FUNCTION user_name_case() RETURNS TRIGGER LANGUAGE plpgsql AS $$
            BEGIN
              NEW."name" := name_case(NEW."name");
              NEW."nickname" := name_case(NEW."nickname");
              RETURN NEW;
            END;
            $$;
            CREATE TRIGGER user_name_case BEFORE INSERT OR UPDATE OF "name", "nickname" ON "User"
              FOR EACH ROW EXECUTE FUNCTION user_name_case();

            CREATE OR REPLACE FUNCTION membership_name_case() RETURNS TRIGGER LANGUAGE plpgsql AS $$
            BEGIN
              NEW."inviteName" := name_case(NEW."inviteName");
              RETURN NEW;
            END;
            $$;
            CREATE TRIGGER membership_name_case BEFORE INSERT OR UPDATE OF "inviteName" ON "Membership"
              FOR EACH ROW EXECUTE FUNCTION membership_name_case();
        SQL);

        // Cópia dos valores anteriores; depois a correção. O título dos processos acompanha a troca do nome das partes
        // (trigger contact_refresh_matter_titles) e a data de alteração volta ao valor anterior, pois só a caixa mudou.
        $db->unprepared(<<<'SQL'
            CREATE SCHEMA IF NOT EXISTS arquivo_caixa_nomes;
            REVOKE ALL ON SCHEMA arquivo_caixa_nomes FROM PUBLIC;
            COMMENT ON SCHEMA arquivo_caixa_nomes IS 'Valores anteriores à caixa dos nomes (11/2026). Somente leitura; o down da migration 2026_11_12_300000_name_case restaura.';

            CREATE TABLE arquivo_caixa_nomes."Contact" AS
              SELECT id, "tenantId", "name", "nickname", "company", "contactPerson", "fatherName", "motherName", "birthplaceCity"
              FROM "Contact"
              WHERE ("name", "nickname", "company", "contactPerson", "fatherName", "motherName", "birthplaceCity")
                IS DISTINCT FROM (name_case("name"), name_case("nickname"), name_case("company"), name_case("contactPerson"),
                  name_case("fatherName"), name_case("motherName"), name_case("birthplaceCity"));
            CREATE TABLE arquivo_caixa_nomes."Matter" AS
              SELECT id, "tenantId", "title", "actionType", "subject", "courtForum", "courtBranch", "courtDivision", "updatedAt"
              FROM "Matter";
            CREATE TABLE arquivo_caixa_nomes."User" AS
              SELECT id, "name", "nickname" FROM "User"
              WHERE ("name", "nickname") IS DISTINCT FROM (name_case("name"), name_case("nickname"));
            CREATE TABLE arquivo_caixa_nomes."Membership" AS
              SELECT id, "tenantId", "inviteName" FROM "Membership"
              WHERE "inviteName" IS DISTINCT FROM name_case("inviteName");

            UPDATE "Contact" c SET "name" = c."name", "nickname" = c."nickname", "company" = c."company",
              "contactPerson" = c."contactPerson", "fatherName" = c."fatherName", "motherName" = c."motherName",
              "birthplaceCity" = c."birthplaceCity"
            FROM arquivo_caixa_nomes."Contact" b WHERE b.id = c.id;
            UPDATE "Matter" m SET "actionType" = m."actionType", "subject" = m."subject", "courtForum" = m."courtForum",
              "courtBranch" = m."courtBranch", "courtDivision" = m."courtDivision"
            WHERE ("actionType", "subject", "courtForum", "courtBranch", "courtDivision")
              IS DISTINCT FROM (name_case("actionType"), name_case("subject"), name_case("courtForum"),
                name_case("courtBranch"), name_case("courtDivision"));
            UPDATE "Matter" m SET "updatedAt" = b."updatedAt"
            FROM arquivo_caixa_nomes."Matter" b WHERE b.id = m.id AND m."updatedAt" IS DISTINCT FROM b."updatedAt";
            UPDATE "User" u SET "name" = u."name", "nickname" = u."nickname" FROM arquivo_caixa_nomes."User" b WHERE b.id = u.id;
            UPDATE "Membership" m SET "inviteName" = m."inviteName" FROM arquivo_caixa_nomes."Membership" b WHERE b.id = m.id;
        SQL);
    }

    public function down(): void
    {
        $db = DB::connection('owner');
        $db->unprepared(<<<'SQL'
            DROP TRIGGER IF EXISTS contact_name_case ON "Contact";
            DROP TRIGGER IF EXISTS matter_name_case ON "Matter";
            DROP TRIGGER IF EXISTS user_name_case ON "User";
            DROP TRIGGER IF EXISTS membership_name_case ON "Membership";
            DROP FUNCTION IF EXISTS contact_name_case();
            DROP FUNCTION IF EXISTS matter_name_case();
            DROP FUNCTION IF EXISTS user_name_case();
            DROP FUNCTION IF EXISTS membership_name_case();

            DO $$
            BEGIN
              IF to_regclass('arquivo_caixa_nomes."Contact"') IS NOT NULL THEN
                UPDATE "Contact" c SET "name" = b."name", "nickname" = b."nickname", "company" = b."company",
                  "contactPerson" = b."contactPerson", "fatherName" = b."fatherName", "motherName" = b."motherName",
                  "birthplaceCity" = b."birthplaceCity"
                FROM arquivo_caixa_nomes."Contact" b WHERE b.id = c.id;
                UPDATE "Matter" m SET "actionType" = b."actionType", "subject" = b."subject", "courtForum" = b."courtForum",
                  "courtBranch" = b."courtBranch", "courtDivision" = b."courtDivision"
                FROM arquivo_caixa_nomes."Matter" b WHERE b.id = m.id;
                UPDATE "Matter" m SET "updatedAt" = b."updatedAt"
                FROM arquivo_caixa_nomes."Matter" b WHERE b.id = m.id AND m."updatedAt" IS DISTINCT FROM b."updatedAt";
                UPDATE "User" u SET "name" = b."name", "nickname" = b."nickname" FROM arquivo_caixa_nomes."User" b WHERE b.id = u.id;
                UPDATE "Membership" m SET "inviteName" = b."inviteName" FROM arquivo_caixa_nomes."Membership" b WHERE b.id = m.id;
              END IF;
            END $$;
            DROP FUNCTION IF EXISTS name_case(TEXT);
            DROP SCHEMA IF EXISTS arquivo_caixa_nomes CASCADE;
        SQL);
    }
};
