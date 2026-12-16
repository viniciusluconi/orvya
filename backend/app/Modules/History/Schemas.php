<?php

namespace App\Modules\History;

use App\Core\Services\FieldHistory;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação do histórico de cada campo (packages/shared/src/schemas/history.ts). */
final class Schemas
{
    public static function entity(): Schema
    {
        return Z::enum(array_keys(FieldHistory::ENTITIES));
    }

    public static function restore(): Schema
    {
        return Z::object([
            'auditId' => Z::string()->min(1),
            'field' => Z::string()->min(1)->max(40),
        ]);
    }
}
