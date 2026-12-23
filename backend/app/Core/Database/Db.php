<?php

namespace App\Core\Database;

use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\DB as Database;

/** Acesso às conexões: `app` (RLS), `admin` (BYPASSRLS) e transações, como `prisma.tx` e `prisma.admin.$transaction`. */
final class Db
{
    public static function app(): ConnectionInterface
    {
        return Database::connection('pgsql');
    }

    public static function admin(): ConnectionInterface
    {
        return Database::connection('admin');
    }

    public static function owner(): ConnectionInterface
    {
        return Database::connection('owner');
    }

    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    public static function tx(callable $fn): mixed
    {
        return self::app()->transaction(fn () => $fn());
    }

    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    public static function adminTx(callable $fn): mixed
    {
        return self::admin()->transaction(fn () => $fn());
    }

    /** Literal seguro para `= ANY(?::text[])`. @param list<string|int> $values */
    public static function arrayParam(array $values): string
    {
        return Casts\PgArray::literal(array_values($values));
    }

    /** Condição "contém", sem diferenciar maiúsculas nem acentos, para `whereRaw` com o termo de LIKE. `$column` é nome fixo do código. */
    public static function textLike(string $column): string
    {
        return "f_unaccent(lower(\"$column\")) LIKE f_unaccent(lower(?))";
    }

    /** Escapa curingas de um termo usado em LIKE. */
    public static function likeEscape(string $term): string
    {
        return addcslashes($term, '\\%_');
    }
}
