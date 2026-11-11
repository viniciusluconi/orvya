<?php

namespace App\Core\Support;

/** Paginação por cursor opaco (offset codificado) e paginação por página do Super Admin. */
final class Pagination
{
    public static function decodeCursor(?string $cursor): int
    {
        if (! $cursor) {
            return 0;
        }
        $decoded = json_decode((string) base64_decode(strtr($cursor, '-_', '+/')), true);
        $n = is_array($decoded) && array_key_exists('o', $decoded) ? Js::number($decoded['o']) : NAN;

        return is_int($n) && $n >= 0 && $n <= 2147483647 ? $n : 0;
    }

    public static function encodeCursor(int $offset): string
    {
        return rtrim(strtr(base64_encode(json_encode(['o' => $offset])), '+/', '-_'), '=');
    }

    /**
     * @param  list<mixed>  $items  busque limit + 1 registros
     * @return array{items: list<mixed>, nextCursor: string|null, total?: int}
     */
    public static function toPage(array $items, int $offset, int $limit, ?int $total = null): array
    {
        $hasMore = count($items) > $limit;
        $page = ['items' => $hasMore ? array_slice($items, 0, $limit) : $items, 'nextCursor' => $hasMore ? self::encodeCursor($offset + $limit) : null];
        if ($total !== null) {
            $page['total'] = $total;
        }

        return $page;
    }

    /** @param array<string, mixed> $q @return array{page: int, pageSize: int, skip: int, take: int} */
    public static function adminPaging(array $q): array
    {
        $requested = Js::number($q['page'] ?? NAN);
        $size = Js::number($q['pageSize'] ?? NAN);
        $pageSize = in_array($size, [20, 30, 50, 60, 100], true) ? $size : 30;
        $page = is_int($requested) && $requested >= 1 && ($requested - 1) * $pageSize <= 2147483647 ? $requested : 1;

        return ['page' => $page, 'pageSize' => $pageSize, 'skip' => ($page - 1) * $pageSize, 'take' => $pageSize];
    }

    /**
     * `?sort=campo:asc|desc` com lista de campos permitidos.
     *
     * @param  list<string>  $allowed
     * @param  array<string, string>  $fallback
     * @return array<string, string>
     */
    public static function parseSort(?string $sort, array $allowed, array $fallback): array
    {
        if (! $sort) {
            return $fallback;
        }
        $parts = explode(':', $sort);
        if (! in_array($parts[0], $allowed, true)) {
            return $fallback;
        }

        return [$parts[0] => ($parts[1] ?? '') === 'desc' ? 'desc' : 'asc'];
    }
}
