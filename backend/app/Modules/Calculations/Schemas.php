<?php

namespace App\Modules\Calculations;

use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Esquemas de `packages/shared/src/calc/contracts.ts` e o da consulta do histórico em calculations.controller.ts. */
final class Schemas
{
    public static function calculationEnvelope(): Schema
    {
        return Z::object([
            'input' => Z::unknown(),
            'expectedUpdatedAt' => Z::string()->datetime()->optional(),
            'matterId' => Z::string()->min(1)->max(64)->nullish(),
            'contactId' => Z::string()->min(1)->max(64)->nullish(),
        ]);
    }

    public static function calculationList(): Schema
    {
        return Z::object([
            'q' => Z::string()->max(400)->optional(),
            'status' => Z::enum(['DRAFT', 'COMPUTED', 'STALE'])->optional(),
            'matterId' => Z::string()->optional(),
            'contactId' => Z::string()->optional(),
            'offset' => Z::coerceNumber()->int()->min(0)->default(0),
            'limit' => Z::coerceNumber()->int()->min(1)->max(100)->default(25),
        ]);
    }

    public static function manualIndex(): Schema
    {
        return Z::object([
            'competence' => Z::string()->regex('/^\d{4}-(0[1-9]|1[0-2])$/D'),
            'value' => Z::string()
                ->regex('/^-?\d{1,2}(\.\d{1,4})?$/D')
                ->refine(static fn ($v) => abs(Js::number($v)) <= 30, 'Informe uma variação entre -30 e 30.'),
        ]);
    }

    public static function indexHistory(): Schema
    {
        return Z::object([
            'code' => Z::string()->optional(),
            'offset' => Z::coerceNumber()->int()->min(0)->default(0),
        ]);
    }
}
