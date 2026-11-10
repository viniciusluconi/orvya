<?php

namespace App\Modules\Ops;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Support\Crypto;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use stdClass;

/** Cliente assinado api → ops-agent (agent-client.ts). Erros do agente são repassados com o mesmo código. */
class AgentClient
{
    /** encodeURIComponent: não escapa ! ' ( ) * . */
    private static function encodeComponent(string $v): string
    {
        return strtr(rawurlencode($v), ['%21' => '!', '%27' => "'", '%28' => '(', '%29' => ')', '%2A' => '*']);
    }

    /** Caminho com a query ordenada (mesma regra do agente, apps/ops-agent/src/hmac.ts). */
    public static function canonicalPath(string $pathWithQuery): string
    {
        $i = strpos($pathWithQuery, '?');
        if ($i === false) {
            return $pathWithQuery;
        }
        $path = substr($pathWithQuery, 0, $i);
        $pairs = [];
        foreach (explode('&', substr($pathWithQuery, $i + 1)) as $part) {
            if ($part === '') {
                continue;
            }
            $kv = explode('=', $part, 2);
            $pairs[] = [urldecode($kv[0]), urldecode($kv[1] ?? '')];
        }
        if ($pairs === []) {
            return $path;
        }
        usort($pairs, static fn ($a, $b) => $a[0] === $b[0] ? strcmp($a[1], $b[1]) : strcmp($a[0], $b[0]));

        return $path.'?'.implode('&', array_map(static fn ($p) => self::encodeComponent($p[0]).'='.self::encodeComponent($p[1]), $pairs));
    }

    /** Cabeçalhos HMAC-SHA256. @param array{secret: string, keyId: string} $c @return array<string, string> */
    public static function signHeaders(array $c, string $method, string $pathWithQuery, string $body, string $actor, string $operationId = '', ?int $now = null): array
    {
        $timestamp = (string) ($now ?? (int) (microtime(true) * 1000));
        $nonce = bin2hex(random_bytes(16));
        $canonical = implode("\n", [strtoupper($method), self::canonicalPath($pathWithQuery), $timestamp, $nonce, $actor, $operationId, hash('sha256', $body)]);

        return [
            'X-Orvya-Key-Id' => $c['keyId'],
            'X-Orvya-Timestamp' => $timestamp,
            'X-Orvya-Nonce' => $nonce,
            'X-Orvya-Actor' => $actor,
            'X-Orvya-Operation-Id' => $operationId,
            'X-Orvya-Signature' => hash_hmac('sha256', $canonical, $c['secret']),
        ];
    }

    public static function agentUnreachable(): AppError
    {
        return new AppError(503, 'AGENT_UNREACHABLE', 'O ops-agent não respondeu. Verifique `systemctl status orvya-ops-agent` no servidor.');
    }

    /** @return array{url: string, keyId: string, secret: string} */
    public function creds(mixed $server): array
    {
        if ($server->isPrimary) {
            $secret = config('orvya.ops_agent.hmac_secret');
            $readSecret = config('orvya.ops_agent.hmac_read_secret');
            if ($secret) {
                return ['url' => (string) config('orvya.ops_agent.url'), 'keyId' => $server->agentKeyId, 'secret' => $secret];
            }
            // Processo sem a chave completa (worker): coleta, mas não opera o host.
            if ($readSecret) {
                return ['url' => (string) config('orvya.ops_agent.url'), 'keyId' => $server->agentKeyId.'-read', 'secret' => $readSecret];
            }
            throw new AppError(503, 'AGENT_NOT_CONFIGURED', 'OPS_AGENT_HMAC_SECRET não configurado.');
        }
        if (! $server->agentSecretEnc) {
            throw new AppError(503, 'AGENT_NOT_CONFIGURED', 'Servidor sem segredo HMAC configurado.');
        }

        return ['url' => $server->agentUrl, 'keyId' => $server->agentKeyId, 'secret' => Crypto::decrypt($server->agentSecretEnc)];
    }

    private function build(string $path, ?array $query): string
    {
        $q = [];
        foreach ($query ?? [] as $k => $v) {
            if ($v === null || $v === '') {
                continue;
            }
            $q[$k] = is_bool($v) ? ($v ? 'true' : 'false') : (string) $v;
        }
        $s = http_build_query($q, '', '&', PHP_QUERY_RFC1738);

        return $s !== '' ? "$path?$s" : $path;
    }

    public function actor(array $o = []): string
    {
        return $o['actor'] ?? Ctx::get()->userId ?? 'system:worker';
    }

    /** @param array{query?: array, body?: mixed, operationId?: string, actor?: string, timeoutMs?: int, stream?: bool} $o */
    public function raw(array $c, string $method, string $path, array $o = []): Response
    {
        $p = $this->build($path, $o['query'] ?? null);
        $body = array_key_exists('body', $o) && $o['body'] !== null ? json_encode($o['body'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) : '';
        $headers = self::signHeaders($c, $method, $p, $body, $this->actor($o), $o['operationId'] ?? '') + ['Accept' => 'application/json'];
        $timeoutMs = $o['timeoutMs'] ?? 35000;
        $options = ['timeout' => $timeoutMs === 0 ? 0 : $timeoutMs / 1000, 'connect_timeout' => 10];
        if ($o['stream'] ?? false) {
            // A leitura expira para o laço do SSE conseguir observar a desconexão do cliente.
            $options += ['stream' => true, 'read_timeout' => 5];
        }
        $request = Http::withHeaders($headers)->withOptions($options);
        if ($body !== '') {
            $request = $request->withBody($body, 'application/json');
        }
        try {
            return $request->send($method, rtrim($c['url'], '/').$p);
        } catch (ConnectionException $e) {
            Log::warning("agente {$c['url']} indisponível: {$e->getMessage()}");
            throw self::agentUnreachable();
        }
    }

    /** JSON do agente: objetos viram arrays, e o objeto vazio continua `stdClass` para sair `{}` nas respostas repassadas. */
    private static function normalize(mixed $value): mixed
    {
        if ($value instanceof stdClass) {
            $vars = get_object_vars($value);
            if ($vars === []) {
                return $value;
            }

            return array_map(self::normalize(...), $vars);
        }

        return is_array($value) ? array_map(self::normalize(...), $value) : $value;
    }

    private static function decode(string $text): mixed
    {
        if ($text === '') {
            return null;
        }
        $json = json_decode($text, false, 512, JSON_BIGINT_AS_STRING);

        return json_last_error() === JSON_ERROR_NONE ? self::normalize($json) : null;
    }

    public function call(array $c, string $method, string $path, array $o = []): mixed
    {
        $res = $this->raw($c, $method, $path, $o);
        $text = $res->body();
        $json = self::decode($text);
        if (! $res->successful()) {
            throw $this->mapError($res->status(), $json, $text);
        }

        return $json;
    }

    public function text(array $c, string $path, array $o = []): string
    {
        $res = $this->raw($c, 'GET', $path, $o);
        $text = $res->body();
        if (! $res->successful()) {
            throw $this->mapError($res->status(), self::decode($text), $text);
        }

        return $text;
    }

    public function mapError(int $status, mixed $json, string $text): AppError
    {
        $e = is_array($json) ? ($json['error'] ?? null) : null;
        $code = is_array($e) ? ($e['code'] ?? null) : null;
        if ($status === 401) {
            Log::error('agente recusou a assinatura: '.(string) $code);

            return new AppError(502, 'UPSTREAM_ERROR', 'O ops-agent recusou a autenticação (verifique o segredo HMAC e o relógio).', ['agentCode' => $code]);
        }
        if ($code) {
            $details = $e['details'] ?? null;

            return new AppError($status, (string) $code, (string) ($e['message'] ?? 'Erro no ops-agent.'), is_array($details) && $details !== [] ? $details : null);
        }

        return new AppError(502, 'UPSTREAM_ERROR', "Resposta inesperada do ops-agent ($status).", ['body' => mb_substr($text, 0, 200)]);
    }
}
