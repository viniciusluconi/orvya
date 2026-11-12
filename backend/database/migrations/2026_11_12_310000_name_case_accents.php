<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Caixa dos nomes, segunda versão (a primeira é 2026_11_12_300000_name_case):
 *
 * - Palavras em maiúsculas com a letra acentuada minúscula, defeito comum nos dados dos tribunais (MONITóRIA, CíVEL,
 *   JOãO), viram "Primeira Letra" em qualquer texto.
 * - Em texto de caixa mista, maiúsculas digitadas só ficam em siglas de até 4 letras (BTG, OAB) e nas siglas conhecidas;
 *   palavras longas viram "Primeira Letra" (Procedimento Comum CÍVEL → Cível) e LTDA vira Ltda.
 *
 * Reaplica a regra nos registros existentes. Os valores anteriores de linhas que ainda não estavam no arquivo
 * arquivo_caixa_nomes entram nele, então o down da primeira migration continua restaurando os valores originais.
 * A data de alteração dos processos volta ao valor de antes desta correção.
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
              -- Sempre "Primeira Letra", mesmo digitadas em maiúsculas no meio de texto misto.
              force_title CONSTANT TEXT[] := ARRAY['LTDA', 'CIA'];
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
              broken BOOLEAN;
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
                IF word = upper(word) OR (word ~ '[A-Z]' AND word !~ '[a-z]') THEN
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
                -- Maiúsculas com a letra acentuada minúscula, defeito comum nos dados dos tribunais (MONITóRIA, CíVEL).
                broken := word ~ '[A-Z]' AND word !~ '[a-z]' AND word <> up;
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
                ELSIF broken THEN
                  result := result || upper(left(word, 1)) || lower(substr(word, 2));
                ELSIF word = up THEN
                  -- Em texto misto, maiúsculas digitadas só ficam em siglas curtas (BTG, OAB); palavras longas viram "Primeira Letra".
                  result := result || CASE WHEN caps OR char_length(word) > 4 OR up = ANY (force_title)
                    THEN left(word, 1) || lower(substr(word, 2)) ELSE word END;
                ELSIF word = low THEN
                  result := result || upper(left(word, 1)) || substr(word, 2);
                ELSE
                  result := result || word;
                END IF;
              END LOOP;
              RETURN result;
            END;
            $fn$;
        SQL);

        $db->unprepared(<<<'SQL'
            INSERT INTO arquivo_caixa_nomes."Contact"
              SELECT id, "tenantId", "name", "nickname", "company", "contactPerson", "fatherName", "motherName", "birthplaceCity"
              FROM "Contact" c
              WHERE ("name", "nickname", "company", "contactPerson", "fatherName", "motherName", "birthplaceCity")
                IS DISTINCT FROM (name_case("name"), name_case("nickname"), name_case("company"), name_case("contactPerson"),
                  name_case("fatherName"), name_case("motherName"), name_case("birthplaceCity"))
                AND NOT EXISTS (SELECT 1 FROM arquivo_caixa_nomes."Contact" b WHERE b.id = c.id);
            INSERT INTO arquivo_caixa_nomes."Matter"
              SELECT id, "tenantId", "title", "actionType", "subject", "courtForum", "courtBranch", "courtDivision", "updatedAt"
              FROM "Matter" m WHERE NOT EXISTS (SELECT 1 FROM arquivo_caixa_nomes."Matter" b WHERE b.id = m.id);
            INSERT INTO arquivo_caixa_nomes."User"
              SELECT id, "name", "nickname" FROM "User" u
              WHERE ("name", "nickname") IS DISTINCT FROM (name_case("name"), name_case("nickname"))
                AND NOT EXISTS (SELECT 1 FROM arquivo_caixa_nomes."User" b WHERE b.id = u.id);
            INSERT INTO arquivo_caixa_nomes."Membership"
              SELECT id, "tenantId", "inviteName" FROM "Membership" m
              WHERE "inviteName" IS DISTINCT FROM name_case("inviteName")
                AND NOT EXISTS (SELECT 1 FROM arquivo_caixa_nomes."Membership" b WHERE b.id = m.id);

            CREATE TEMP TABLE name_case_matter_updated_at ON COMMIT DROP AS SELECT id, "updatedAt" FROM "Matter";

            UPDATE "Contact" c SET "name" = c."name", "nickname" = c."nickname", "company" = c."company",
              "contactPerson" = c."contactPerson", "fatherName" = c."fatherName", "motherName" = c."motherName",
              "birthplaceCity" = c."birthplaceCity"
            WHERE ("name", "nickname", "company", "contactPerson", "fatherName", "motherName", "birthplaceCity")
              IS DISTINCT FROM (name_case("name"), name_case("nickname"), name_case("company"), name_case("contactPerson"),
                name_case("fatherName"), name_case("motherName"), name_case("birthplaceCity"));
            UPDATE "Matter" m SET "actionType" = m."actionType", "subject" = m."subject", "courtForum" = m."courtForum",
              "courtBranch" = m."courtBranch", "courtDivision" = m."courtDivision"
            WHERE ("actionType", "subject", "courtForum", "courtBranch", "courtDivision")
              IS DISTINCT FROM (name_case("actionType"), name_case("subject"), name_case("courtForum"),
                name_case("courtBranch"), name_case("courtDivision"));
            UPDATE "Matter" m SET "updatedAt" = t."updatedAt"
            FROM name_case_matter_updated_at t WHERE t.id = m.id AND m."updatedAt" IS DISTINCT FROM t."updatedAt";
            UPDATE "User" u SET "name" = u."name", "nickname" = u."nickname"
            WHERE ("name", "nickname") IS DISTINCT FROM (name_case("name"), name_case("nickname"));
            UPDATE "Membership" m SET "inviteName" = m."inviteName" WHERE "inviteName" IS DISTINCT FROM name_case("inviteName");
        SQL);
    }

    public function down(): void
    {
        // A regra é idempotente: os valores originais voltam com o down de 2026_11_12_300000_name_case, que restaura
        // arquivo_caixa_nomes (inclusive as linhas incluídas aqui) e remove a função e os triggers.
    }
};
