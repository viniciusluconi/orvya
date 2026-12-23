<?php

namespace App\Core\Database;

use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\DB as Database;
use Normalizer;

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

    /** Grafias que `longTextLike` trata como o mesmo caractere, como no `f_unaccent`. */
    private const VARIANTS = [
        'aáàâãäåāăą', 'cçćĉċč', 'dðďđ', 'eéèêëēĕėęě', 'gĝğġģ', 'hĥħ', 'iíìîïĩīĭįı', 'jĵ', 'kķ', 'lĺļľŀł', 'nñńņňŋ', 'oóòôõöøōŏő',
        'rŕŗř', 'sśŝşš', 'tţťŧ', 'uúùûüũūŭůűų', 'wŵ', 'yýÿŷ', 'zźżž', '-‐‑‒–—―', "'‘’", '"“”',
    ];

    /**
     * O mesmo que `textLike` para texto longo sem índice (andamentos, publicações): tirar o acento de cada linha custa cerca
     * de 3 vezes mais que procurar cada letra com e sem acento numa expressão regular. Uso: `whereRaw(...Db::longTextLike(...))`.
     *
     * @param  string  $column  nome fixo do código
     * @param  string  $term  o que a pessoa digitou, sem curingas
     * @return array{0: string, 1: array{0: string}}
     */
    public static function longTextLike(string $column, string $term): array
    {
        $pattern = '';
        foreach (mb_str_split(mb_strtolower(Normalizer::normalize($term) ?: $term)) as $char) {
            $variants = array_find(self::VARIANTS, static fn (string $group) => str_contains($group, $char));
            $pattern .= $variants !== null ? "[$variants]" : (ctype_punct($char) ? '\\'.$char : $char);
        }

        return ["\"$column\" ~* ?", [$pattern]];
    }

    /** Escapa curingas de um termo usado em LIKE. */
    public static function likeEscape(string $term): string
    {
        return addcslashes($term, '\\%_');
    }
}
