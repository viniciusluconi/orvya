<?php

namespace App\Modules\Portal;

use App\Core\Shared\Schemas\Common;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Portal do Cliente (packages/shared/src/schemas/portal.ts); os itens seguem os de contatos. */
final class Schemas
{
    private static function required(): Schema
    {
        return Z::string()->trim()->min(1, 'Obrigatório');
    }

    /** Lista de processos: sem `limit` devolve tudo (clientes antigos); com ele, página `{ items, nextCursor, total }`. */
    public static function matters(): Schema
    {
        return Z::object([
            'limit' => Z::coerceNumber()->int()->min(1)->max(100)->optional(),
            'cursor' => Z::string()->optional(),
        ]);
    }

    public static function profile(): Schema
    {
        $str = Common::optStr();

        return Z::object([
            'phones' => Z::array(Z::object([
                'type' => Z::string()->default('MOBILE_BUSINESS'),
                'number' => self::required(),
                'operator' => $str,
            ]))->max(10)->default([]),
            'emails' => Z::array(Z::object([
                'type' => Z::string()->default('BUSINESS'),
                'address' => Z::string()->trim()->toLowerCase()->min(1, 'Obrigatório')->email('E-mail inválido.'),
            ]))->max(10)->default([]),
            'addresses' => Z::array(Z::object([
                'type' => Z::string()->default('BUSINESS'),
                'zipCode' => self::required(),
                'street' => self::required(),
                'number' => self::required(),
                'district' => self::required(),
                'complement' => $str,
                'city' => self::required(),
                'state' => self::required(),
                'country' => self::required(),
            ]))->max(5)->default([]),
        ]);
    }
}
