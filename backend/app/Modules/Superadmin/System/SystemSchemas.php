<?php

namespace App\Modules\Superadmin\System;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

final class SystemSchemas
{
    public static function release(): Schema
    {
        return Z::object([
            'version' => Z::string()->trim()->min(1, 'Informe a nova versão.')->max(20),
            'notes' => Z::string()->trim()->min(1, 'Informe as notas da revisão.')->max(5000),
            'changes' => Z::string()->trim()->min(1, 'Informe ao menos uma alteração.')->max(10000),
        ]);
    }

    public static function releaseNotes(): Schema
    {
        return Z::object([
            'kind' => Z::enum(['notes', 'changes']),
            'version' => Z::string()->max(20)->optional()->nullable(),
            'notes' => Z::string()->max(5000)->optional()->nullable(),
            'changes' => Z::string()->max(10000)->optional()->nullable(),
        ]);
    }

    public static function hostname(): Schema
    {
        return Z::object(['hostname' => Z::string()->trim()->min(1, 'Informe o nome do host.')->max(253)]);
    }

    public static function dns(): Schema
    {
        return Z::object(['servers' => Z::array(Z::string()->max(45))->max(HostAgent::MAX_DNS, 'Informe no máximo '.HostAgent::MAX_DNS.' servidores DNS.')]);
    }
}
