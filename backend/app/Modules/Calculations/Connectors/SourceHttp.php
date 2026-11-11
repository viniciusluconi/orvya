<?php

namespace App\Modules\Calculations\Connectors;

use App\Core\Shared\Calc\Engine\Dec;
use App\Core\Support\Js;
use App\Modules\Calculations\CalculationRuntime;
use App\Modules\Calculations\Outbound;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Sleep;
use Throwable;

/**
 * Rede dos conectores de índices (connectors/http.ts): timeout de 30 s e novas tentativas depois de 2, 8 e 30 s em falha de rede,
 * timeout, HTTP 5xx/429 ou página HTML no lugar do JSON. HTTP 4xx volta para o chamador. APIs públicas, sem chaves.
 */
final class SourceHttp
{
    public const NUMERIC = '/^-?\d+(\.\d+)?$/D';

    private const TIMEOUT_SECONDS = 30;

    private const RETRY_DELAYS_MS = [2_000, 8_000, 30_000];

    private const RESPONSE_MAX_BYTES = 32 * 1024 * 1024;

    /** Fonte que esgotou as tentativas fica "fora do ar" por 10 min: as consultas seguintes ao mesmo host fazem uma tentativa só. */
    private const HOST_DOWN_MS = 10 * 60_000;

    /** @var array<string, int> */
    public static array $hostDownUntil = [];

    /** Página HTML ou corpo vazio com HTTP 2xx no lugar do JSON: indisponibilidade da fonte, não formato novo. */
    private static function isUnusableBody(Response $response, string $body): bool
    {
        $type = (string) $response->header('Content-Type');
        $trimmed = Js::trim($body);

        return preg_match('/text\/html/i', $type) === 1 || $trimmed === '' || $trimmed[0] === '<';
    }

    /**
     * @param  array{jsonBody?: mixed, accept?: string}  $options  `jsonBody` envia POST; sem ele, GET. A B3 responde `""` a `Accept: application/json`.
     * @return array{status: int, body: string, url: string}
     */
    public static function fetchText(string $url, array $options = []): array
    {
        $accept = $options['accept'] ?? 'application/json';
        $cancel = CalculationRuntime::routineSignal();
        $host = (string) parse_url($url, PHP_URL_HOST);
        $retries = (self::$hostDownUntil[$host] ?? 0) > Js::now() ? 0 : count(self::RETRY_DELAYS_MS);
        for ($attempt = 0; ; $attempt++) {
            if ($cancel?->aborted) {
                throw new SourceUnavailable($url);
            }
            try {
                $init = ['accept' => $accept, 'timeout' => self::TIMEOUT_SECONDS];
                if (array_key_exists('jsonBody', $options)) {
                    $init['jsonBody'] = $options['jsonBody'];
                }
                $deadline = microtime(true) + self::TIMEOUT_SECONDS;
                $response = Outbound::fetchFixed($url, $init);
                $body = Outbound::readLimitedText($response, self::RESPONSE_MAX_BYTES, $deadline);
                $status = $response->status();
                $retryable = $status >= 500 || $status === 429 || ($status < 300 && self::isUnusableBody($response, $body));
                if (! $retryable) {
                    unset(self::$hostDownUntil[$host]);

                    return ['status' => $status, 'body' => $body, 'url' => $url];
                }
            } catch (Throwable) {
                // falha de rede ou timeout: tenta de novo
            }
            if ($attempt >= $retries || $cancel?->aborted) {
                if (! $cancel?->aborted) {
                    self::$hostDownUntil[$host] = Js::now() + self::HOST_DOWN_MS;
                }
                throw new SourceUnavailable($url);
            }
            Sleep::for(self::RETRY_DELAYS_MS[$attempt])->milliseconds();
        }
    }

    public static function sha256(string $text): string
    {
        return hash('sha256', $text);
    }

    /** Número de uma resposta JSON em texto decimal, sem expoente: a menor representação que volta ao mesmo número, que é a publicada. */
    public static function jsonDecimalText(mixed $value): ?string
    {
        if (! is_int($value) && ! (is_float($value) && is_finite($value))) {
            return null;
        }
        $text = Dec::of(self::shortest($value))->toFixed();

        return preg_match(self::NUMERIC, $text) ? $text : null;
    }

    private static function shortest(int|float $value): string
    {
        if (is_int($value)) {
            return (string) $value;
        }
        $previous = ini_set('serialize_precision', '-1');
        $text = json_encode($value, JSON_THROW_ON_ERROR);
        if ($previous !== false) {
            ini_set('serialize_precision', $previous);
        }

        return $text;
    }
}
