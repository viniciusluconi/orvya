<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use ReflectionProperty;
use Symfony\Component\Process\Process;
use Tests\ApiClient;
use Tests\PortaLivre;

/**
 * Concorrência entre processos de verdade: um servidor `php -S` com vários workers atende as requisições,
 * e o teste segura um bloqueio do Postgres numa transação própria, como o `ActivitiesConcurrencyTest`.
 *
 * Fluxo: `hold()` trava o recurso; `fire()` manda uma requisição e espera, por `pg_blocking_pids` e
 * `pg_locks`, que ela fique parada atrás de quem se espera (o próprio teste ou a requisição anterior);
 * `release()` confirma a transação e `finish()` colhe as respostas. Uma requisição que não chega ao
 * bloqueio esperado reprova o teste, que é como a remoção de um `FOR UPDATE` ou a troca da ordem das
 * travas aparece.
 */
trait ConcorrenciaReal
{
    private ?Process $server = null;

    private int $port = 0;

    private int $holderPid = 0;

    /** @var list<int> */
    private array $knownPids = [];

    /** @var \CurlMultiHandle|null */
    private $multi = null;

    /** @var list<\CurlHandle> */
    private array $handles = [];

    private string $forwardedFor = '';

    protected function startServer(int $workers = 4): void
    {
        $this->port = PortaLivre::escolhe();
        $this->forwardedFor = '10.'.random_int(1, 254).'.'.random_int(1, 254).'.'.random_int(1, 254);
        $this->server = new Process(['php', '-S', "127.0.0.1:{$this->port}", '-t', 'public', 'public/index.php'], base_path(), self::serverEnv() + ['PHP_CLI_SERVER_WORKERS' => (string) $workers]);
        $this->server->setTimeout(null);
        $this->server->start();
        $deadline = microtime(true) + 15;
        do {
            $socket = @fsockopen('127.0.0.1', $this->port, $errno, $error, 0.2);
            if ($socket) {
                fclose($socket);

                return;
            }
            usleep(100000);
        } while (microtime(true) < $deadline);
        $this->fail('Servidor de teste não iniciou: '.$this->server->getErrorOutput());
    }

    protected function stopServer(): void
    {
        // Uma falha antes da liberação não pode deixar a trava presa para o próximo teste.
        while (Db::admin()->transactionLevel() > 0) {
            Db::admin()->rollBack();
        }
        if ($this->multi) {
            foreach ($this->handles as $handle) {
                curl_multi_remove_handle($this->multi, $handle);
            }
            curl_multi_close($this->multi);
            $this->multi = null;
        }
        $this->handles = [];
        $this->knownPids = [];
        $this->server?->stop(0);
        $this->server = null;
    }

    /** @return array<string, string> */
    private static function serverEnv(): array
    {
        return ['APP_ENV' => 'testing', 'APP_DEBUG' => 'true', 'DB_DATABASE' => 'orvya_test', 'REDIS_DB' => '15', 'REDIS_CACHE_DB' => '14', 'REDIS_PREFIX' => 'orvya_test:', 'S3_BUCKET' => 'orvya-test-files', 'CACHE_STORE' => 'array', 'QUEUE_CONNECTION' => 'redis', 'LOG_LEVEL' => 'error'];
    }

    /** Requisição autenticada (sessão do `ApiClient`) ou anônima (`$client` nulo), com CSRF e um IP próprio do teste. */
    protected function request(?ApiClient $client, string $method, string $path, mixed $body = null, array $headers = []): \CurlHandle
    {
        $cookie = 'orvya_csrf=teste-csrf-token';
        if ($client) {
            $token = (new ReflectionProperty(ApiClient::class, 'sessionToken'))->getValue($client);
            $cookie = "orvya_sid=$token; $cookie";
        }
        $ch = curl_init("http://127.0.0.1:{$this->port}/api/v1$path");
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 60,
            CURLOPT_HTTPHEADER => array_merge(['Accept: application/json', 'X-CSRF-Token: teste-csrf-token', "Cookie: $cookie", "X-Forwarded-For: {$this->forwardedFor}"], $body !== null ? ['Content-Type: application/json'] : [], $headers),
        ]);
        if ($body !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body === [] ? new \stdClass : $body));
        }

        return $ch;
    }

    /** Abre a transação do teste e executa a trava (`SELECT ... FOR UPDATE`, `pg_advisory_xact_lock` etc.). */
    protected function hold(string $sql, array $bindings = []): int
    {
        Db::admin()->beginTransaction();
        $this->holderPid = (int) Db::admin()->selectOne('SELECT pg_backend_pid() AS pid')->pid;
        Db::admin()->select($sql, $bindings);
        $this->knownPids = [$this->holderPid];

        return $this->holderPid;
    }

    protected function holdAdvisory(string $key): int
    {
        return $this->hold('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [$key]);
    }

    private function pump(): int
    {
        curl_multi_exec($this->multi, $running);
        curl_multi_select($this->multi, 0.02);

        return $running;
    }

    /**
     * Envia a requisição e espera até ela ficar parada no banco atrás de `$blockedBy` (pid do teste por padrão).
     * Devolve o pid do backend da requisição. Com `$lockType`, confere em `pg_locks` o tipo da trava não concedida
     * (`advisory` para `pg_advisory_xact_lock`; `transactionid` ou `tuple` para linhas).
     */
    protected function fire(\CurlHandle $handle, ?int $blockedBy = null, ?string $lockType = null): int
    {
        $this->multi ??= curl_multi_init();
        curl_multi_add_handle($this->multi, $handle);
        $this->handles[] = $handle;
        $deadline = microtime(true) + 20;
        $pid = null;
        $known = '{'.implode(',', $this->knownPids).'}';
        do {
            $this->pump();
            // Sem `$blockedBy`: qualquer ponto da fila atrás do teste (o segundo a esperar a mesma linha espera o primeiro).
            $row = $blockedBy !== null
                ? Db::owner()->selectOne('SELECT a.pid FROM pg_stat_activity a WHERE a.datname = current_database() AND ?::int = ANY(pg_blocking_pids(a.pid)) AND a.pid <> ALL(?::int[]) LIMIT 1', [$blockedBy, $known])
                : Db::owner()->selectOne('WITH RECURSIVE waiting(pid) AS (SELECT ?::int UNION SELECT a.pid FROM pg_stat_activity a JOIN waiting b ON b.pid = ANY(pg_blocking_pids(a.pid)) WHERE a.datname = current_database()) SELECT pid FROM waiting WHERE pid <> ALL(?::int[]) LIMIT 1', [$this->holderPid, $known]);
            $pid = $row ? (int) $row->pid : null;
        } while ($pid === null && microtime(true) < $deadline);
        $this->assertNotNull($pid, 'A requisição não chegou ao bloqueio esperado: '.json_encode(array_map(static fn ($h) => [curl_getinfo($h, CURLINFO_HTTP_CODE), mb_substr((string) curl_multi_getcontent($h), 0, 400)], $this->handles), JSON_UNESCAPED_UNICODE));
        $waiting = Db::owner()->select('SELECT locktype FROM pg_locks WHERE pid = ? AND NOT granted', [$pid]);
        $this->assertNotEmpty($waiting, 'pg_locks não mostra a espera da requisição.');
        if ($lockType !== null) {
            $this->assertContains($lockType, array_map(static fn ($l) => $l->locktype, $waiting), 'Trava esperada não é a do pg_locks.');
        }
        $this->knownPids[] = $pid;

        return $pid;
    }

    /** Envia sem esperar bloqueio (para quem deve responder logo, ex.: recusa por trava ocupada). */
    protected function fireFree(\CurlHandle $handle): void
    {
        $this->multi ??= curl_multi_init();
        curl_multi_add_handle($this->multi, $handle);
        $this->handles[] = $handle;
    }

    /** Espera a resposta de uma requisição enquanto as demais seguem presas. @return array{status: int, body: array} */
    protected function awaitOne(\CurlHandle $handle, float $timeout = 20): array
    {
        $deadline = microtime(true) + $timeout;
        do {
            $this->pump();
            $info = curl_getinfo($handle, CURLINFO_HTTP_CODE);
            $done = false;
            while ($msg = curl_multi_info_read($this->multi)) {
                if ($msg['handle'] === $handle) {
                    $done = true;
                }
            }
            if ($done) {
                break;
            }
        } while (microtime(true) < $deadline);
        $this->assertTrue($done ?? false, 'A requisição não respondeu enquanto a trava estava presa.');

        return ['status' => curl_getinfo($handle, CURLINFO_HTTP_CODE), 'body' => (array) json_decode((string) curl_multi_getcontent($handle), true)];
    }

    /** Quantas conexões seguem presas, direta ou indiretamente, atrás do teste. */
    protected function blockedBehindHolder(): int
    {
        return Db::owner()->selectOne('WITH RECURSIVE waiting(pid) AS (SELECT ?::int UNION SELECT a.pid FROM pg_stat_activity a JOIN waiting b ON b.pid = ANY(pg_blocking_pids(a.pid)) WHERE a.datname = current_database()) SELECT (count(*) - 1)::int AS count FROM waiting', [$this->holderPid])->count;
    }

    protected function release(): void
    {
        Db::admin()->commit();
    }

    /** Espera todas as respostas. @return list<array{status: int, body: array}> */
    protected function finish(): array
    {
        $deadline = microtime(true) + 60;
        do {
            $running = $this->pump();
        } while ($running > 0 && microtime(true) < $deadline);
        $out = [];
        foreach ($this->handles as $handle) {
            $out[] = ['status' => curl_getinfo($handle, CURLINFO_HTTP_CODE), 'body' => (array) json_decode((string) curl_multi_getcontent($handle), true)];
            curl_multi_remove_handle($this->multi, $handle);
        }
        curl_multi_close($this->multi);
        $this->multi = null;
        $this->handles = [];

        return $out;
    }

    /** Espera uma condição (trabalho que o servidor faz depois de responder, como o webhook processado no `terminating`). */
    protected function eventually(callable $condition, float $timeout = 20): void
    {
        $deadline = microtime(true) + $timeout;
        while (! $condition() && microtime(true) < $deadline) {
            usleep(100000);
        }
    }

    /** @param list<array{status: int}> $responses @return list<int> */
    protected static function statuses(array $responses): array
    {
        $statuses = array_column($responses, 'status');
        sort($statuses);

        return $statuses;
    }
}
