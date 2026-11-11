<?php

namespace App\Core\Logging;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Últimos erros da aplicação (Super Admin › Painel). Os contêineres registram o log na saída padrão, sem arquivo; os
 * erros (nível error ou acima) também entram numa lista curta no Redis, compartilhada pela API, pelas filas e pelo
 * agendador. Só a mensagem (até 300 caracteres) e o tipo da exceção: nada do contexto, que pode ter dados pessoais.
 */
class RecentErrors
{
    public const KEY = 'sa:recent-errors';

    public const MAX = 200;

    public static function record(string $level, string $message, ?string $exception = null): void
    {
        try {
            $entry = json_encode([
                'at' => Carbon::now()->utc()->format('Y-m-d\TH:i:s.v\Z'),
                'level' => strtoupper($level),
                'message' => mb_strimwidth(trim((string) preg_replace('/\s+/u', ' ', $message)), 0, 300, '…'),
                'exception' => $exception,
                'env' => app()->environment(),
            ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
            $redis = Redis::connection();
            $redis->lpush(self::KEY, $entry);
            $redis->ltrim(self::KEY, 0, self::MAX - 1);
        } catch (Throwable) {
            // Registrar o erro nunca pode causar outro erro.
        }
    }

    /** @return array<int, array{at: string, level: string, message: string, exception: string|null}> */
    public function list(int $limit = 50): array
    {
        try {
            $rows = (array) Redis::connection()->lrange(self::KEY, 0, self::MAX - 1);
        } catch (Throwable) {
            return [];
        }
        $env = app()->environment();
        $out = [];
        foreach ($rows as $row) {
            $e = json_decode((string) $row, true);
            if (! is_array($e) || ($e['env'] ?? $env) !== $env) {
                continue;
            }
            $out[] = ['at' => (string) ($e['at'] ?? ''), 'level' => (string) ($e['level'] ?? 'ERROR'), 'message' => (string) ($e['message'] ?? ''), 'exception' => $e['exception'] ?? null];
            if (count($out) >= $limit) {
                break;
            }
        }

        return $out;
    }

    public function clear(): void
    {
        try {
            Redis::connection()->del(self::KEY);
        } catch (Throwable) {
            // Sem Redis, não há o que limpar.
        }
    }
}
