<?php

namespace App\Modules\Efi;

use App\Core\Support\Crypto;
use App\Core\Support\Js;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Tokens OAuth da Efí. O original guarda o token na memória do processo Node, que atende várias requisições; no PHP
 * cada requisição é um processo de vida curta, então o token fica também no Redis (cifrado, com o prazo do próprio
 * token) para manter o reaproveitamento entre chamadas. Sem Redis, vale só a memória da requisição.
 */
final class EfiTokenCache
{
    /** @var array<string, array{token: string, expiresAt: int}> */
    private static array $memory = [];

    private static function redisKey(string $ns, string $key): string
    {
        return "efi:token:$ns:".hash('sha256', $key);
    }

    public static function get(string $ns, string $key): ?string
    {
        $id = "$ns|$key";
        $hit = self::$memory[$id] ?? null;
        if ($hit === null) {
            try {
                $raw = Redis::connection()->get(self::redisKey($ns, $key));
                $decoded = is_string($raw) && $raw !== '' ? json_decode(Crypto::decrypt($raw), true) : null;
                if (is_array($decoded) && is_string($decoded['token'] ?? null) && is_int($decoded['expiresAt'] ?? null)) {
                    $hit = self::$memory[$id] = ['token' => $decoded['token'], 'expiresAt' => $decoded['expiresAt']];
                }
            } catch (Throwable) {
                $hit = null;
            }
        }

        return $hit !== null && $hit['expiresAt'] > Js::now() ? $hit['token'] : null;
    }

    public static function put(string $ns, string $key, string $token, int $expiresAt): void
    {
        self::$memory["$ns|$key"] = ['token' => $token, 'expiresAt' => $expiresAt];
        try {
            $ttl = max(1, (int) ceil(($expiresAt - Js::now()) / 1000));
            Redis::connection()->set(self::redisKey($ns, $key), Crypto::encrypt((string) json_encode(['token' => $token, 'expiresAt' => $expiresAt])), 'EX', $ttl);
        } catch (Throwable) {
            // Redis fora: o token vale só nesta requisição
        }
    }

    /** Esquece os tokens do cliente (testes). */
    public static function reset(string $ns): void
    {
        foreach (array_keys(self::$memory) as $id) {
            if (str_starts_with($id, "$ns|")) {
                unset(self::$memory[$id]);
            }
        }
        try {
            $client = Redis::connection()->client();
            $base = (string) $client->getOption(\Redis::OPT_PREFIX);
            $cursor = null;
            do {
                $keys = $client->scan($cursor, $base."efi:token:$ns:*", 200);
                if (is_array($keys) && $keys !== []) {
                    $client->del(array_map(static fn ($k) => substr($k, strlen($base)), $keys));
                }
            } while ($cursor !== 0 && $cursor !== null);
        } catch (Throwable) {
            // Redis fora: nada a limpar
        }
    }
}
