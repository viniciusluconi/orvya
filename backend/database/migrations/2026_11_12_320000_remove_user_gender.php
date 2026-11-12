<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Remove o gênero do usuário por decisão do responsável: a coluna "User"."gender" e o tipo "UserGender", usado só por
 * ela. A escolha saiu do cadastro, do convite, da instalação e de Meu perfil. Os valores gravados não são arquivados
 * (remoção intencional). O gênero do contato ("Contact"."gender", texto) não muda.
 * Durante a troca de versão, a tela antiga ainda envia `gender`: a API descarta a chave sem gravá-la.
 * As migrations SQL originais (database/sql/migrations) seguem intactas como histórico.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared(<<<'SQL'
            ALTER TABLE "User" DROP COLUMN IF EXISTS "gender";
            -- O tipo só cai se nada mais o usar.
            DO $$ BEGIN
              DROP TYPE IF EXISTS "UserGender";
            EXCEPTION WHEN dependent_objects_still_exist THEN
              RAISE NOTICE 'Tipo "UserGender" mantido: ainda há objetos que dependem dele.';
            END $$;
        SQL);
    }

    public function down(): void
    {
        // Volta só a estrutura, com a coluna vazia: os gêneros apagados no up não são recuperáveis.
        DB::connection('owner')->unprepared(<<<'SQL'
            DO $$ BEGIN
              CREATE TYPE "UserGender" AS ENUM ('MALE', 'FEMALE');
            EXCEPTION WHEN duplicate_object THEN NULL;
            END $$;
            ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "gender" "UserGender";
        SQL);
    }
};
