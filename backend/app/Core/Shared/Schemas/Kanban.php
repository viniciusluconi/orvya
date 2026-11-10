<?php

namespace App\Core\Shared\Schemas;

use App\Core\Shared\Enums;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Quadros, colunas e cartões (packages/shared/src/schemas/kanban.ts). */
class Kanban
{
    public static function kanbanColumn(): Schema
    {
        return Z::object([
            'id' => Z::string()->optional(),
            'name' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(25, 'Máximo de 25 caracteres'),
            'position' => Z::coerceNumber('Obrigatório')->int('Inteiro')->min(1, 'Mínimo 1')->max(99),
            'mapsToStatus' => Z::union([Z::enum(Enums::ACTIVITY_STATUSES), Z::literal(''), Z::null()])->optional()
                ->transform(static fn ($v) => Js::truthy($v) ? $v : null),
        ]);
    }

    public static function kanbanBoard(): Schema
    {
        return Z::object([
            'name' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(30, 'Máximo de 30 caracteres'),
            'columns' => Z::array(self::kanbanColumn())->max(20, 'Máximo de 20 colunas')->default([])
                ->transform(static fn (array $cols) => $cols !== [] ? $cols : [
                    ['name' => 'A Fazer', 'position' => 1, 'mapsToStatus' => null],
                    ['name' => 'Fazendo', 'position' => 2, 'mapsToStatus' => null],
                    ['name' => 'Concluído', 'position' => 3, 'mapsToStatus' => 'DONE'],
                ]),
        ]);
    }

    public static function kanbanCardsQuery(): Schema
    {
        return Z::object([
            'from' => Z::union([Common::isoDate(), Common::isoDateTime()])->optional(),
            'to' => Z::union([Common::isoDate(), Common::isoDateTime()])->optional(),
            'responsibleIds' => Activities::csvList(),
            'types' => Activities::csvList()->pipe(Z::array(Z::enum(Enums::ACTIVITY_TYPES))->optional()),
            'q' => Z::string()->optional(),
            'limit' => Z::coerceNumber()->int()->min(1)->max(100)->default(20),
            'cursor' => Z::string()->optional(),
        ]);
    }

    public static function kanbanMove(): Schema
    {
        return Z::object([
            'columnId' => Z::string()->min(1, 'Obrigatório'),
            'position' => Z::coerceNumber()->int()->min(0)->default(0),
        ]);
    }
}
