<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Remoção da caixa de e-mail do Super Admin (08/12/2026): saem as assinaturas e os modelos da caixa e o registro das
 * mensagens recebidas que não são devolução. As mensagens continuam na Hostinger. O envio, as devoluções e os bloqueios
 * não mudam.
 */
return new class extends Migration
{
    public function up(): void
    {
        $owner = DB::connection('owner');
        $owner->table('GlobalSetting')->where('key', 'email.library')->delete();
        $owner->table('EmailInbound')->where('kind', '!=', 'BOUNCE')->delete();
    }
};
