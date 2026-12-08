<?php

namespace App\Modules\Captain;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação do motor do Amicus (Super Admin › Amicus). */
final class Schemas
{
    public static function settings(): Schema
    {
        return Z::object([
            'apiKey' => Z::string()->trim()->max(300)->regex('/^sk-ant-[A-Za-z0-9_\-]{10,}$/D', 'Chave da API ou token do Claude Code inválido: começa com sk-ant-.')->optional()->nullable(),
            'officeProvider' => Z::enum(CaptainSettings::PROVIDERS, 'Conta inválida.')->optional(),
            'removeKey' => Z::boolean()->optional(),
        ]);
    }
}
