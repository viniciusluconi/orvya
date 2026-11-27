<?php

namespace App\Modules\Superadmin\System;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

final class SystemSchemas
{
    /** Notas da versão: um campo só, curto e objetivo (uma alteração por linha). */
    public const NOTES_MAX = 5000;

    public static function release(): Schema
    {
        return Z::object([
            'version' => Z::string()->trim()->min(1, 'Informe a nova versão.')->max(20),
            'notes' => Z::string()->trim()->max(self::NOTES_MAX, 'Use no máximo '.self::NOTES_MAX.' caracteres nas notas.')->default(''),
        ]);
    }

    public static function releaseNotes(): Schema
    {
        return Z::object([
            'version' => Z::string()->max(20)->optional()->nullable(),
        ]);
    }

    public static function saveReleaseNotes(): Schema
    {
        return Z::object([
            'version' => Z::string()->trim()->min(1, 'Informe a nova versão.')->max(20),
            'notes' => Z::string()->trim()->min(1, 'Informe as notas da versão.')->max(self::NOTES_MAX, 'Use no máximo '.self::NOTES_MAX.' caracteres nas notas.'),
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
