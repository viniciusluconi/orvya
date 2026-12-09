<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * pgvector na instalação (08/12/2026): a base de conhecimento do Captain guarda o embedding de cada trecho de
 * documento numa coluna `vector` e compara por distância de cosseno, então o tipo precisa existir antes das tabelas.
 *
 * A extensão vem na imagem do Postgres (infra/docker/postgres.Dockerfile) e é criada no schema `public`, onde ficam as
 * tabelas do Orvya. Quem roda a migration é o dono do banco, que é quem pode criar extensão.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared('CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;');
    }

    public function down(): void
    {
        // As tabelas com coluna `vector` são derrubadas pelas suas próprias migrations antes desta.
        DB::connection('owner')->unprepared('DROP EXTENSION IF EXISTS vector;');
    }
};
