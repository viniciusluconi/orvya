<?php

namespace App\Modules\Captain;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação das configurações do Captain (Super Admin › Captain). */
final class Schemas
{
    public static function settings(): Schema
    {
        return Z::object([
            'apiKey' => Z::string()->trim()->max(300)->regex('/^sk-ant-[A-Za-z0-9_\-]{10,}$/D', 'Chave de API inválida: ela começa com sk-ant-.')->optional()->nullable(),
            'removeKey' => Z::boolean()->optional(),
        ]);
    }
}
