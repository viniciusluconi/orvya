<?php

namespace App\Modules\Captain;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação das configurações do Assistente (Super Admin › Assistente). */
final class Schemas
{
    public static function settings(): Schema
    {
        return Z::object([
            'apiKey' => Z::string()->trim()->max(300)->regex('/^sk-ant-[A-Za-z0-9_\-]{10,}$/D', 'Chave de API inválida: ela começa com sk-ant-.')->optional()->nullable(),
            'removeKey' => Z::boolean()->optional(),
            'subscriptionToken' => Z::string()->trim()->max(400)->regex('/^sk-ant-oat[A-Za-z0-9_\-]{10,}$/D', 'Token inválido: ele começa com sk-ant-oat (gerado por claude setup-token).')->optional()->nullable(),
            'removeSubscription' => Z::boolean()->optional(),
            'subscriptionTenantId' => Z::string()->trim()->max(40)->optional()->nullable(),
        ]);
    }
}
