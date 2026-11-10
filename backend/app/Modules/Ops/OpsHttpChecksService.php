<?php

namespace App\Modules\Ops;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Core\Support\Network;
use App\Models\OpsHttpCheck;
use App\Models\OpsHttpCheckResult;
use GuzzleHttp\Psr7\Uri;
use GuzzleHttp\Psr7\UriResolver;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use Throwable;

/** Destino recusado antes de qualquer conexão com a rede interna. */
class BlockedTarget extends RuntimeException
{
    public function __construct()
    {
        parent::__construct('Destino interno bloqueado. Autorize o host em OPS_HTTPCHECK_ALLOWED_HOSTS, se for intencional.');
    }
}

/** Checagens HTTP de uptime, com proteção SSRF em cada salto (httpchecks.service.ts). */
class OpsHttpChecksService
{
    private const MAX_REDIRECTS = 5;

    private const REDIRECT_STATUS = [301, 302, 303, 307, 308];

    private const KEYWORD_BYTES = 65536;

    public function __construct(private AuditService $audit, private OpsNetProbe $net) {}

    /** Partes da URL com o host como o WHATWG URL o entenderia; o IPv4 em forma numérica antiga vira quatro octetos. */
    private static function parse(string $raw): array
    {
        if (preg_match('/[\\\\\s\x00-\x1f\x7f]/', $raw) === 1) {
            throw new BlockedTarget;
        }
        $parts = parse_url($raw);
        if ($parts === false || ! isset($parts['scheme'])) {
            throw new RuntimeException('URL inválida');
        }
        $scheme = strtolower($parts['scheme']);
        if ($scheme !== 'http' && $scheme !== 'https') {
            throw new BlockedTarget;
        }
        if (! isset($parts['host']) || $parts['host'] === '') {
            throw new RuntimeException('URL inválida');
        }

        return ['scheme' => $scheme, 'host' => self::legacyIpv4(strtolower(trim($parts['host'], '[]'))), 'port' => (int) ($parts['port'] ?? ($scheme === 'https' ? 443 : 80))];
    }

    /** 2130706433, 0x7f.1, 0177.0.0.1 → 127.0.0.1. Outros nomes voltam como vieram. */
    private static function legacyIpv4(string $host): string
    {
        $name = str_ends_with($host, '.') ? substr($host, 0, -1) : $host;
        $labels = explode('.', $name);
        if (count($labels) > 4 || preg_match('/^(0x[0-9a-f]*|\d+)$/D', end($labels)) !== 1) {
            return $host;
        }
        $numbers = [];
        foreach ($labels as $label) {
            if (preg_match('/^0x[0-9a-f]*$/D', $label) === 1) {
                $numbers[] = strlen($label) > 2 ? hexdec(substr($label, 2)) : 0;
            } elseif (preg_match('/^0[0-7]+$/D', $label) === 1) {
                $numbers[] = octdec($label);
            } elseif (ctype_digit($label)) {
                $numbers[] = (float) $label;
            } else {
                return $host;
            }
        }
        $last = array_pop($numbers);
        $value = $last;
        foreach ($numbers as $i => $n) {
            if ($n > 255) {
                return $host;
            }
            $value += $n * 256 ** (3 - $i);
        }
        if ($value > 0xFFFFFFFF || $last >= 256 ** (4 - count($numbers))) {
            return $host;
        }

        return long2ip((int) $value);
    }

    /** O host do próprio sistema é o alvo das checagens padrão; os demais precisam de autorização explícita. */
    private static function isAllowedHost(string $host): bool
    {
        $allowed = array_filter(array_map(static fn ($h) => strtolower(trim($h)), explode(',', (string) config('orvya.ops_agent.httpcheck_allowed_hosts'))));
        $app = strtolower((string) parse_url((string) config('app.url'), PHP_URL_HOST));

        return $host === $app || in_array($host, $allowed, true);
    }

    private static function isIp(string $host): bool
    {
        return filter_var($host, FILTER_VALIDATE_IP) !== false;
    }

    /** IP literal não passa pelo DNS: é conferido aqui, em cada salto. */
    private static function assertTarget(string $url): array
    {
        $parts = self::parse($url);
        if (self::isIp($parts['host']) && Network::isInternalAddress($parts['host']) && ! self::isAllowedHost($parts['host'])) {
            throw new BlockedTarget;
        }

        return $parts;
    }

    /**
     * Endereços conferidos com que a conexão será feita. A lista vai ao cURL em CURLOPT_RESOLVE: o endereço usado é
     * exatamente o conferido, sem janela de DNS rebinding. @return list<string>|null `null` quando não há o que fixar.
     */
    private function pinned(array $parts): ?array
    {
        if (self::isIp($parts['host']) || self::isAllowedHost($parts['host'])) {
            return null;
        }
        $found = $this->net->resolve($parts['host']);
        foreach ($found as $address) {
            if (Network::isInternalAddress($address)) {
                throw new BlockedTarget;
            }
        }
        if ($found === []) {
            throw new RuntimeException('não foi possível resolver o host');
        }

        return $found;
    }

    /** Segue redirecionamentos um a um: cada destino passa pelas mesmas barreiras do primeiro. */
    private function requestGuarded(string $start, string $method, float $deadline, bool $keepBody): array
    {
        $url = $start;
        for ($hop = 0; ; $hop++) {
            $parts = self::assertTarget($url);
            $pins = $this->pinned($parts);
            $remaining = max(0.001, $deadline - microtime(true));
            $buffer = '';
            $curl = [
                CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
                // Guarda só o início do corpo: o tempo limite da checagem limita o restante da transferência.
                CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use (&$buffer, $keepBody): int {
                    if ($keepBody && strlen($buffer) < self::KEYWORD_BYTES) {
                        $buffer .= substr($chunk, 0, self::KEYWORD_BYTES - strlen($buffer));
                    }

                    return strlen($chunk);
                },
            ];
            if ($pins !== null) {
                $curl[CURLOPT_RESOLVE] = [$parts['host'].':'.$parts['port'].':'.implode(',', array_map(static fn ($ip) => str_contains($ip, ':') ? "[$ip]" : $ip, $pins))];
            }
            $res = Http::withHeaders(['User-Agent' => 'Orvya-Uptime/1.0'])
                ->withoutRedirecting()
                ->withOptions(['timeout' => $remaining, 'connect_timeout' => $remaining, 'proxy' => '', 'curl' => $curl])
                ->send($method, $url);
            $location = $res->header('Location');
            if (! in_array($res->status(), self::REDIRECT_STATUS, true) || $location === '') {
                return [$res, $buffer !== '' ? $buffer : substr($res->body(), 0, self::KEYWORD_BYTES), $pins[0] ?? null];
            }
            if ($hop === self::MAX_REDIRECTS) {
                throw new RuntimeException('redirecionamentos demais');
            }
            $url = (string) UriResolver::resolve(new Uri($url), new Uri($location));
        }
    }

    /** Uma busca indexada por checagem, em uma única ida ao banco. @return array<string, OpsHttpCheckResult> */
    private function lastResults(array $ids): array
    {
        if ($ids === []) {
            return [];
        }
        $rows = Db::admin()->select('SELECT r.* FROM "OpsHttpCheck" c CROSS JOIN LATERAL (SELECT * FROM "OpsHttpCheckResult" WHERE "checkId" = c.id ORDER BY at DESC, id DESC LIMIT 1) r WHERE c.id = ANY(?::text[])', [Db::arrayParam($ids)]);

        return OpsHttpCheckResult::admin()->hydrate(array_map(static fn ($r) => (array) $r, $rows))->keyBy('checkId')->all();
    }

    public function list(): array
    {
        $checks = OpsHttpCheck::admin()->orderBy('createdAt')->get();
        if ($checks->isEmpty()) {
            return [];
        }
        $stats = Db::admin()->select(<<<'SQL'
            SELECT "checkId",
              avg(CASE WHEN ok THEN 1 ELSE 0 END) FILTER (WHERE "at" >= now() - interval '24 hours') AS up24,
              avg(CASE WHEN ok THEN 1 ELSE 0 END) FILTER (WHERE "at" >= now() - interval '7 days') AS up7,
              avg(CASE WHEN ok THEN 1 ELSE 0 END) AS up30,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY "latencyMs") FILTER (WHERE "at" >= now() - interval '24 hours') AS p50,
              percentile_cont(0.95) WITHIN GROUP (ORDER BY "latencyMs") FILTER (WHERE "at" >= now() - interval '24 hours') AS p95
            FROM "OpsHttpCheckResult" WHERE "at" >= now() - interval '30 days' GROUP BY "checkId"
            SQL);
        $byId = [];
        foreach ($stats as $s) {
            $byId[$s->checkId] = $s;
        }
        $latest = $this->lastResults($checks->pluck('id')->all());
        $pctOf = static fn ($v) => $v === null ? null : floor((float) $v * 10000 + 0.5) / 100;
        $roundOf = static fn ($v) => $v === null ? null : (int) floor((float) $v + 0.5);

        return $checks->map(static function ($c) use ($byId, $latest, $pctOf, $roundOf) {
            $s = $byId[$c->id] ?? null;

            return array_merge($c->toArray(), [
                'last' => isset($latest[$c->id]) ? $latest[$c->id]->toArray() : null,
                'uptime24h' => $pctOf($s?->up24),
                'uptime7d' => $pctOf($s?->up7),
                'uptime30d' => $pctOf($s?->up30),
                'latencyP50' => $roundOf($s?->p50),
                'latencyP95' => $roundOf($s?->p95),
            ]);
        })->all();
    }

    public function get(string $id): OpsHttpCheck
    {
        $c = OpsHttpCheck::admin()->find($id);
        if (! $c) {
            throw Errors::notFound('Checagem não encontrada.');
        }

        return $c;
    }

    /** Recusa cedo o que `runOne` bloquearia. DNS indisponível não impede cadastrar: a execução confere de novo. */
    private function assertUrl(string $raw): void
    {
        try {
            $parts = self::assertTarget($raw);
            if (self::isIp($parts['host']) || self::isAllowedHost($parts['host'])) {
                return;
            }
            foreach ($this->net->resolve($parts['host']) as $address) {
                if (Network::isInternalAddress($address)) {
                    throw new BlockedTarget;
                }
            }
        } catch (BlockedTarget $e) {
            throw Errors::field('url', $e->getMessage());
        }
    }

    public function create(array $input): OpsHttpCheck
    {
        $this->assertUrl($input['url']);
        $c = OpsHttpCheck::admin()->create($input);
        $this->audit->log(['action' => 'ops.httpCheck.create', 'entity' => 'OpsHttpCheck', 'entityId' => $c->id, 'after' => $c->toArray(), 'tenantId' => null]);

        return $c;
    }

    public function update(string $id, array $input): OpsHttpCheck
    {
        $c = $this->get($id);
        $before = $c->toArray();
        if (Js::truthy($input['url'] ?? null)) {
            $this->assertUrl($input['url']);
        }
        $c->update($input);
        $this->audit->log(['action' => 'ops.httpCheck.update', 'entity' => 'OpsHttpCheck', 'entityId' => $id, 'before' => $before, 'after' => $c->toArray(), 'tenantId' => null]);

        return $c;
    }

    public function remove(string $id): void
    {
        $before = $this->get($id)->toArray();
        OpsHttpCheckResult::admin()->where('checkId', $id)->delete();
        OpsHttpCheck::admin()->where('id', $id)->delete();
        $this->audit->log(['action' => 'ops.httpCheck.delete', 'entity' => 'OpsHttpCheck', 'entityId' => $id, 'before' => $before, 'tenantId' => null]);
    }

    public function results(string $id, array $q): array
    {
        $this->get($id);
        $to = Js::truthy($q['to'] ?? null) ? Carbon::parse($q['to'])->utc() : Carbon::now();
        $from = Js::truthy($q['from'] ?? null) ? Carbon::parse($q['from'])->utc() : $to->copy()->subDay();

        return OpsHttpCheckResult::admin()->where('checkId', $id)->where('at', '>=', $from)->where('at', '<=', $to)->orderBy('at')->limit(5000)->get()->all();
    }

    /** Executa as checagens cujo intervalo venceu. A trava vale entre processos: o agendador roda a cada 30 s. */
    public function runDue(?Carbon $now = null): array
    {
        $now ??= Carbon::now();
        $lock = Cache::lock('ops:httpchecks:run', 300);
        if (! $lock->get()) {
            return ['skipped' => true];
        }
        try {
            $checks = OpsHttpCheck::admin()->where('isActive', true)->get();
            $latest = $this->lastResults($checks->pluck('id')->all());
            $ran = 0;
            foreach ($checks as $c) {
                $last = $latest[$c->id] ?? null;
                if (! $last || $now->getTimestampMs() - $last->at->getTimestampMs() >= $c->intervalSeconds * 1000 - 5000) {
                    $this->runOne($c);
                    $ran++;
                }
            }

            return ['checks' => $checks->count(), 'ran' => $ran];
        } finally {
            $lock->release();
        }
    }

    public function runOne(OpsHttpCheck $c): OpsHttpCheckResult
    {
        $started = microtime(true);
        $deadline = $started + $c->timeoutMs / 1000;
        $ok = false;
        $status = null;
        $error = null;
        $blocked = false;
        $ip = null;
        try {
            [$res, $body, $ip] = $this->requestGuarded($c->url, $c->method, $deadline, Js::truthy($c->keyword) && $c->method === 'GET');
            $status = $res->status();
            $ok = $status === $c->expectedStatus;
            if (! $ok) {
                $error = "Status $status (esperado {$c->expectedStatus})";
            }
            if ($ok && Js::truthy($c->keyword) && $c->method === 'GET' && ! str_contains($body, $c->keyword)) {
                $ok = false;
                $error = "Palavra-chave \"{$c->keyword}\" não encontrada";
            }
        } catch (BlockedTarget $e) {
            $blocked = true;
            $error = $e->getMessage();
        } catch (Throwable $e) {
            $timedOut = microtime(true) >= $deadline || ($e instanceof ConnectionException && str_contains($e->getMessage(), 'timed out'));
            $error = $timedOut ? "Tempo limite ({$c->timeoutMs} ms)" : "Falha de conexão: {$e->getMessage()}";
        }
        $latencyMs = (int) round((microtime(true) - $started) * 1000);
        $tls = null;
        if ($c->checkTls && str_starts_with($c->url, 'https://') && ! $blocked) {
            $tls = $this->tlsFor($c->url, $ip);
        }

        return OpsHttpCheckResult::admin()->create(['checkId' => $c->id, 'ok' => $ok, 'status' => $status, 'latencyMs' => $latencyMs, 'tlsDaysLeft' => $tls, 'error' => $error !== null ? mb_substr($error, 0, 300) : null]);
    }

    /** A leitura do certificado passa pelas mesmas barreiras da requisição, ainda que ela tenha falhado antes do fim. */
    private function tlsFor(string $url, ?string $ip): ?int
    {
        try {
            $parts = self::assertTarget($url);
            $ip ??= $this->pinned($parts)[0] ?? null;

            return $this->net->tlsDaysLeft($parts['host'], $parts['port'], 5000, $ip);
        } catch (Throwable) {
            return null;
        }
    }
}
