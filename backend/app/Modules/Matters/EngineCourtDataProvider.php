<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Services\EngineClient;
use App\Core\Shared\CourtCodes;
use App\Core\Support\Js;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;

/**
 * Provedor real: os conectores vivem no serviço Node (services/engine), como documentado no README dele.
 *
 * `POST /v1/court/provider/<método>` com `{ context, cnj | oabNumber + uf, courtCode, since, options }` e resposta `{ result }`.
 * Callbacks não atravessam HTTP: `assertActive` que seja callable roda antes e depois da chamada, e no formato
 * `{ lawsuitMonitorId, attempt }` é conferido pelo serviço a cada etapa; `onSnapshot` recebe o `snapshot` da resposta;
 * `onResults` usa a resposta NDJSON (`stream: true`), com cada lote entregue assim que chega; `onGaps` recebe o `gaps` da
 * busca por OAB. `onAccepted` não é chamado pelo provedor real.
 */
class EngineCourtDataProvider implements CourtDataProvider
{
    public string $name = 'tribunais-cnj';

    private const PREFIX = '/v1/court/provider/';

    /** Coletas passam por filas e pausas dos conectores: bem acima do padrão do EngineClient. */
    private const TIMEOUT = 300;

    /**
     * A busca por OAB percorre todas as publicações do advogado e relê, uma a uma, as dos processos sem as partes, sob o
     * limite de consultas por minuto do DJEN: com mais de mil processos passa de 30 min. Abaixo do prazo de 3.400 s dos
     * jobs `monitors.search` e `monitors.oab.weekly`.
     */
    private const OAB_TIMEOUT = 3300;

    private const SERIALIZABLE_OPTIONS = ['idempotencyKey', 'selectedSource', 'parameters', 'modalityId', 'resumeSearchId', 'grade', 'automatic'];

    public function __construct(private EngineClient $engine) {}

    /** `Ctx` do original no serviço. Os campos são opcionais: nulos ficam de fora. */
    private static function context(): array
    {
        $c = Ctx::get();

        return array_filter([
            'requestId' => $c->requestId,
            'ip' => $c->ip,
            'userAgent' => $c->userAgent,
            'userId' => $c->userId,
            'userName' => $c->userName,
            'tenantId' => $c->tenantId,
            'platformRole' => $c->platformRole,
            'sessionId' => $c->sessionId,
            'impersonatedBy' => $c->impersonatedBy,
            'impersonationMode' => $c->impersonationMode,
            'member' => $c->member ? ['profile' => $c->member->profile] : null,
        ], static fn ($value) => $value !== null);
    }

    private static function remoteOptions(?array $options): mixed
    {
        $remote = array_intersect_key($options ?? [], array_flip(self::SERIALIZABLE_OPTIONS));
        $assert = $options['assertActive'] ?? null;
        if (is_array($assert) && ! is_callable($assert)) {
            $remote['assertActive'] = $assert;
        }

        return Js::obj($remote);
    }

    private static function assertActive(?array $options): void
    {
        $assert = $options['assertActive'] ?? null;
        if (is_callable($assert)) {
            $assert();
        }
    }

    private static function instant(?Carbon $date): ?string
    {
        return $date?->copy()->utc()->format('Y-m-d\TH:i:s.v\Z');
    }

    /** @param array<string, mixed> $args @return array<string, mixed> */
    private function call(string $method, array $args, ?array $options, int $timeout = self::TIMEOUT): array
    {
        self::assertActive($options);
        $response = $this->engine->json(self::PREFIX.$method, ['context' => self::context(), 'options' => self::remoteOptions($options)] + $args, $timeout);
        self::assertActive($options);

        return is_array($response) ? $response : [];
    }

    public function searchByCnj(string $cnjNumber, ?string $courtCode = null, ?array $options = null): ?array
    {
        $response = $this->call('searchByCnj', ['cnj' => $cnjNumber, 'courtCode' => CourtCodes::external($courtCode)], $options);

        return is_array($response['result'] ?? null) ? self::withCourtCode($response['result']) : null;
    }

    public function searchByOab(string $oabNumber, string $oabUf, ?string $courtCode = null, ?Carbon $since = null, ?array $options = null): array
    {
        $args = ['oabNumber' => $oabNumber, 'uf' => $oabUf, 'courtCode' => CourtCodes::external($courtCode), 'since' => self::instant($since)];
        if (isset($options['onResults'])) {
            return $this->streamOab($args, $options);
        }
        $response = $this->call('searchByOab', $args, $options, self::OAB_TIMEOUT);
        self::reportGaps($options, $response['gaps'] ?? null);

        return is_array($response['result'] ?? null) ? self::withCourtCodes($response['result']) : [];
    }

    private static function reportGaps(?array $options, mixed $gaps): void
    {
        if (isset($options['onGaps']) && is_array($gaps)) {
            ($options['onGaps'])($gaps);
        }
    }

    /**
     * Lotes prontos chegam em NDJSON: `{"event":"results","lawsuits":[...]}` e, ao final, `result` ou `error`.
     *
     * @param  array<string, mixed>  $args
     * @return list<array<string, mixed>>
     */
    private function streamOab(array $args, array $options): array
    {
        self::assertActive($options);
        try {
            $response = Http::baseUrl((string) config('orvya.engine.url'))
                ->withToken((string) config('orvya.engine.token'))
                ->withOptions(['stream' => true, 'read_timeout' => self::OAB_TIMEOUT])
                ->accept('application/x-ndjson')
                ->connectTimeout(5)
                ->timeout(self::OAB_TIMEOUT)
                ->post(self::PREFIX.'searchByOab', ['context' => self::context(), 'options' => self::remoteOptions($options), 'stream' => true] + $args);
        } catch (ConnectionException) {
            throw new AppError(503, 'ENGINE_UNAVAILABLE', 'Serviço de processamento indisponível. Tente novamente em instantes.');
        }
        if (! $response->successful()) {
            throw self::httpError($response);
        }

        $body = $response->toPsrResponse()->getBody();
        $buffer = '';
        $result = null;
        $gaps = null;
        $consume = static function (string $line) use ($options, &$result, &$gaps) {
            if (Js::trim($line) === '') {
                return;
            }
            $event = json_decode($line, true);
            if (! is_array($event)) {
                throw new AppError(502, 'UPSTREAM_ERROR', 'Falha no serviço de processamento.');
            }
            match ($event['event'] ?? null) {
                'results' => ($options['onResults'])(self::withCourtCodes(is_array($event['lawsuits'] ?? null) ? $event['lawsuits'] : [])),
                'result' => [$result, $gaps] = [$event['result'] ?? [], $event['gaps'] ?? null],
                'error' => throw self::streamError($event['error'] ?? []),
                default => null,
            };
        };
        while (! $body->eof()) {
            $buffer .= $body->read(8192);
            while (($position = strpos($buffer, "\n")) !== false) {
                $consume(substr($buffer, 0, $position));
                $buffer = substr($buffer, $position + 1);
            }
        }
        $consume($buffer);
        if ($result === null) {
            throw new AppError(502, 'UPSTREAM_ERROR', 'Falha no serviço de processamento.');
        }
        self::assertActive($options);
        self::reportGaps($options, $gaps);

        return self::withCourtCodes(is_array($result) ? $result : []);
    }

    /**
     * Sigla do tribunal no formato do app ("TRF4" → "TRF-4") antes de o resultado chegar aos processos e monitoramentos.
     *
     * @param  array<string, mixed>  $lawsuit
     * @return array<string, mixed>
     */
    private static function withCourtCode(array $lawsuit): array
    {
        if (array_key_exists('courtCode', $lawsuit) && is_string($lawsuit['courtCode'])) {
            $lawsuit['courtCode'] = CourtCodes::normalize($lawsuit['courtCode']);
        }

        return $lawsuit;
    }

    /**
     * @param  array<array-key, mixed>  $lawsuits
     * @return list<mixed>
     */
    private static function withCourtCodes(array $lawsuits): array
    {
        return array_map(static fn ($lawsuit) => is_array($lawsuit) ? self::withCourtCode($lawsuit) : $lawsuit, array_values($lawsuits));
    }

    private static function httpError(Response $response): AppError
    {
        $error = $response->json('error');
        if (is_array($error) && isset($error['code'], $error['message'])) {
            return new AppError($response->status(), (string) $error['code'], (string) $error['message'], isset($error['details']) && is_array($error['details']) ? $error['details'] : null);
        }

        return new AppError(502, 'UPSTREAM_ERROR', 'Falha no serviço de processamento.');
    }

    /** O evento de erro não traz o status HTTP: vale o documentado para cada código. */
    private static function streamError(array $error): AppError
    {
        $code = (string) ($error['code'] ?? 'UPSTREAM_ERROR');
        $status = match ($code) {
            'SEARCH_STOPPED' => 409,
            'COURT_CAPACITY', 'RATE_LIMITED' => 429,
            'UPSTREAM_ERROR' => 502,
            'DATABASE_BUSY' => 503,
            'INTERNAL' => 500,
            default => 422,
        };

        return new AppError($status, $code, (string) ($error['message'] ?? 'Falha no serviço de processamento.'), isset($error['details']) && is_array($error['details']) ? $error['details'] : null);
    }

    public function fetchMovements(string $cnjNumber, ?string $courtCode = null, ?Carbon $since = null, ?array $options = null): array
    {
        $response = $this->call('fetchMovements', ['cnj' => $cnjNumber, 'courtCode' => CourtCodes::external($courtCode), 'since' => self::instant($since)], $options);
        if (isset($options['onSnapshot'], $response['snapshot'])) {
            ($options['onSnapshot'])(is_array($response['snapshot']) ? self::withCourtCode($response['snapshot']) : $response['snapshot']);
        }

        return is_array($response['result'] ?? null) ? array_values($response['result']) : [];
    }
}
