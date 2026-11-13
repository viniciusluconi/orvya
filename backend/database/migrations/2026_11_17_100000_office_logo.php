<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Logotipo do escritório ("Tenant"."logoKey"): imagem enviada em Configurações › Escritório e inserida no lugar da
 * variável ${Logo_escritório} dos modelos em Word. A chave aponta para o armazenamento do escritório
 * (tenants/<id>/office-logo/...); sem logotipo, a variável continua saindo em branco.
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::connection('owner')->unprepared('ALTER TABLE "Tenant" ADD COLUMN IF NOT EXISTS "logoKey" TEXT;');
    }

    public function down(): void
    {
        // O arquivo do logotipo fica no armazenamento; só a referência sai.
        DB::connection('owner')->unprepared('ALTER TABLE "Tenant" DROP COLUMN IF EXISTS "logoKey";');
    }
};
