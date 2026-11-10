<?php

namespace App\Modules\Efi;

use App\Core\Shared\Schemas\Common;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Esquemas usados pelo módulo Efí (subscription.ts e efi-account.controller.ts). */
final class Schemas
{
    public const STATEMENT_SOURCE_LABEL = [
        'PIX_IN' => 'Pix recebido',
        'PIX_OUT' => 'Pix enviado',
        'REFUND_IN' => 'Devolução recebida',
        'REFUND_OUT' => 'Devolução enviada',
        'BOLETO' => 'Boleto pago',
        'FEE' => 'Tarifa',
        'OTHER' => 'Movimentação',
    ];

    public const STATEMENT_STATUS_LABEL = [
        'REALIZADO' => 'Realizado',
        'EM_PROCESSAMENTO' => 'Em processamento',
        'NAO_REALIZADO' => 'Não realizado',
        'DEVOLVIDO' => 'Devolvido',
    ];

    private static function optText(int $max): Schema
    {
        return Z::string()->trim()->max($max)->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    public static function statementQuery(): Schema
    {
        return Z::object([
            'from' => Common::optIsoDate(),
            'to' => Common::optIsoDate(),
            'direction' => Z::enum(['IN', 'OUT'])->or(Z::literal('')->transform(static fn () => Z::undefined()))->optional(),
            'q' => self::optText(120),
            'page' => Z::coerceNumber()->int()->min(1)->default(1),
            'pageSize' => Z::coerceNumber()->int()->min(1)->max(200)->default(50),
        ]);
    }

    public static function freshQuery(): Schema
    {
        return Z::object([
            'fresh' => Z::union([Z::boolean(), Z::enum(['true', 'false', '1', '0'])])->optional()->transform(static fn ($v) => $v === true || $v === 'true' || $v === '1'),
        ]);
    }
}
