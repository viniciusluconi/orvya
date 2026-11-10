<?php

namespace App\Core\Database;

/** Identificadores no formato cuid (25 caracteres, prefixo "c"), os mesmos gerados pelo Prisma. */
final class Cuid
{
    private static ?int $counter = null;

    private static ?string $fingerprint = null;

    private const BASE = 1679616; // 36^4

    public static function generate(): string
    {
        self::$counter ??= random_int(0, self::BASE - 1);
        self::$counter = (self::$counter + 1) % self::BASE;

        return 'c'.base_convert((string) (int) (microtime(true) * 1000), 10, 36)
            .self::block(self::$counter)
            .self::fingerprint()
            .self::block(random_int(0, self::BASE - 1))
            .self::block(random_int(0, self::BASE - 1));
    }

    private static function block(int $value): string
    {
        return str_pad(base_convert((string) $value, 10, 36), 4, '0', STR_PAD_LEFT);
    }

    private static function fingerprint(): string
    {
        if (self::$fingerprint === null) {
            $pid = str_pad(base_convert((string) getmypid(), 10, 36), 2, '0', STR_PAD_LEFT);
            $host = gethostname() ?: 'orvya';
            $sum = strlen($host) + 36;
            foreach (str_split($host) as $char) {
                $sum += ord($char);
            }
            self::$fingerprint = substr($pid, -2).str_pad(base_convert((string) $sum, 10, 36), 2, '0', STR_PAD_LEFT);
        }

        return substr(self::$fingerprint, 0, 4);
    }
}
