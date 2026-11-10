<?php

namespace App\Core\Shared\Schemas;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Widgets da Área de trabalho (packages/shared/src/schemas/workspace.ts). */
class Workspace
{
    private static function count(): Schema
    {
        return Z::number()->int()->nonnegative();
    }

    public static function workspaceSummary(): Schema
    {
        $count = self::count();

        return Z::object([
            'commitments' => Z::object(['today' => $count, 'overdue' => $count, 'next7Days' => $count]),
            'matters' => Z::object(['newMovementsToday' => $count, 'withoutMovements30dActive' => $count, 'withoutMovements60dActive' => $count]),
            'signatures' => Z::object(['pending' => $count, 'signedToday' => $count, 'canceled' => $count]),
        ]);
    }

    public static function workspaceCalendarQuery(): Schema
    {
        return Z::object(['month' => Z::string()->regex('/^\d{4}-(0[1-9]|1[0-2])$/D', 'Mês inválido')]);
    }

    /** Compromissos em aberto por dia do mês; dias sem compromisso ficam de fora. */
    public static function workspaceCalendar(): Schema
    {
        return Z::object(['days' => Z::record(Z::string(), self::count())]);
    }

    /** Null significa ausência de permissão; zero continua significando ausência de valores. */
    public static function workspaceStatistics(): Schema
    {
        $count = self::count();
        $money = Z::string()->regex('/^-?\d+(\.\d{1,2})?$/D')->nullable();

        return Z::object([
            'activeConsultations' => $count,
            'honorariesToBill' => $money,
            'expensesToBill' => $money,
            'documents30d' => $count,
            'movements30d' => $count,
            'updatedAt' => Common::isoDateTime(),
        ]);
    }
}
