<?php

namespace App\Modules\Consultations;

use App\Core\Shared\Schemas\Common;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação do módulo de atendimentos (packages/shared/src/schemas/consultations.ts). */
final class Schemas
{
    public const CONSULTATION_STATUS_LABEL = ['ACTIVE' => 'Ativo', 'CLOSED' => 'Encerrado'];

    private static function clientIds(): Schema
    {
        return Z::array(Z::string())->min(1, 'Informe ao menos um cliente');
    }

    private static function subject(): Schema
    {
        return Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(300, 'Máximo de 300 caracteres');
    }

    public static function create(): Schema
    {
        return Z::object([
            'clientIds' => self::clientIds(),
            'subject' => self::subject(),
            'matterId' => Common::optId(),
            'responsibleId' => Common::optId(),
            // 1º registro do atendimento (rich text).
            'noteHtml' => Z::string('Obrigatório')->min(1, 'Obrigatório'),
        ]);
    }

    public static function update(): Schema
    {
        return Z::object(['clientIds' => self::clientIds(), 'subject' => self::subject(), 'matterId' => Common::optId(), 'responsibleId' => Common::optId()]);
    }

    public static function note(): Schema
    {
        return Z::object([
            'contentHtml' => Z::string('Obrigatório')->min(1, 'Obrigatório'),
            'occurredAt' => Z::string()->datetime(['offset' => true])->optional()->nullable(),
        ]);
    }

    public static function listQuery(): Schema
    {
        return Z::object([
            'limit' => Z::coerceNumber()->int()->min(1)->max(200)->default(25),
            'cursor' => Z::string()->optional(),
            'q' => Z::string()->optional(),
            'status' => Z::enum(['ACTIVE', 'CLOSED', 'ALL'])->default('ACTIVE'),
            'clientId' => Z::string()->optional(),
            'matterId' => Z::string()->optional(),
            'from' => Common::optIsoDate(),
            'to' => Common::optIsoDate(),
        ]);
    }

    public static function convert(): Schema
    {
        return Z::object(['type' => Z::enum(['LAWSUIT', 'CASE'])]);
    }
}
