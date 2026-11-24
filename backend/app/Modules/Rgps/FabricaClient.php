<?php

namespace App\Modules\Rgps;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * Chamadas à API pública da Fábrica de Cálculos (contrato OpenAPI em /docs-api, versão 1.5.33 conferida em 24/11/2026).
 * Cálculos e leituras de documentos exigem a chave `x-api-key`; fundamentos, marcos temporais e as tabelas de índices
 * são públicos. Toda resposta vem no envelope da PDPJ-br: `{status: "ok", code, messages, result, permalink?,
 * demonstrativoPdf?}` ou `{status: "error", code, errorCode?, messages, result: null}`.
 *
 * O Orvya só chama a Fábrica com a integração ligada (FabricaSettings). Cálculos e leituras rodam em jobs com novas
 * tentativas (RgpsModule); aqui a falha só é classificada (FabricaException).
 */
class FabricaClient
{
    /**
     * Identificação do Orvya em toda chamada à Fábrica, inclusive no teste da chave (FabricaSettings::test). A borda da
     * Fábrica (Akamai) segura sem resposta, ou derruba, o pedido com User-Agent de biblioteca genérica (GuzzleHttp, curl)
     * ou de navegador sem interface; com este, responde normalmente (conferido em 24/11/2026).
     */
    public const USER_AGENT = 'Orvya/1.0 (calculos-previdenciarios)';

    public function __construct(private FabricaSettings $settings) {}

    private function request(bool $auth, int $timeout): PendingRequest
    {
        if (! $this->settings->enabled()) {
            throw new FabricaException('A integração com a Fábrica de Cálculos está desligada.', 'auth');
        }
        $headers = ['User-Agent' => self::USER_AGENT];
        if ($auth) {
            $key = $this->settings->apiKey();
            if ($key === null) {
                throw new FabricaException('A integração com a Fábrica de Cálculos está sem chave de API.', 'auth');
            }
            $headers['x-api-key'] = $key;
        }

        return Http::baseUrl(FabricaSettings::baseUrl())->acceptJson()->withHeaders($headers)->connectTimeout(10)->timeout($timeout);
    }

    /**
     * Cálculo (corpo JSON). `$query` leva `demonstrativo` e `permalink` quando a rota aceita.
     *
     * @param  array<string, mixed>  $body
     * @param  array<string, scalar>  $query
     * @return array<string, mixed> envelope com status "ok"
     */
    public function post(string $path, array $body, array $query = [], int $timeout = 150): array
    {
        $url = $query === [] ? $path : $path.'?'.http_build_query(array_map(static fn ($v) => is_bool($v) ? ($v ? 'true' : 'false') : $v, $query));

        return $this->send(fn () => $this->request(true, $timeout)->asJson()->post($url, $body === [] ? new \stdClass : $body));
    }

    /**
     * Leitura de documento (multipart com o campo `file`): CNIS, carta de concessão, RDCTC, PAP, JSON do PrevJud e os
     * arquivos `.calc` das calculadoras.
     *
     * @return array<string, mixed>
     */
    public function upload(string $path, string $bytes, string $fileName, string $mime, int $timeout = 240): array
    {
        return $this->send(fn () => $this->request(true, $timeout)->attach('file', $bytes, $fileName, ['Content-Type' => $mime])->post($path));
    }

    /**
     * Consulta (GET): sem cota na Fábrica. `$auth` false para as rotas públicas (índices, fundamentos).
     *
     * @param  array<string, scalar>  $query
     * @return array<string, mixed>
     */
    public function get(string $path, array $query = [], bool $auth = true, int $timeout = 25): array
    {
        return $this->send(fn () => $this->request($auth, $timeout)->get($path, $query));
    }

    /** @param callable(): Response $call @return array<string, mixed> */
    private function send(callable $call): array
    {
        try {
            $response = $call();
        } catch (ConnectionException $e) {
            throw new FabricaException('A Fábrica de Cálculos não respondeu a tempo.', 'unavailable');
        } catch (FabricaException $e) {
            throw $e;
        } catch (Throwable $e) {
            throw new FabricaException('Não foi possível falar com a Fábrica de Cálculos.', 'unavailable');
        }

        return self::envelope($response);
    }

    /** @return array<string, mixed> */
    public static function envelope(Response $response): array
    {
        $status = $response->status();
        $body = null;
        try {
            $body = $response->json();
        } catch (Throwable) {
        }
        $body = is_array($body) ? $body : [];
        $messages = array_values(array_filter(array_map(static fn ($m) => is_scalar($m) ? trim((string) $m) : '', (array) ($body['messages'] ?? [])), static fn ($m) => $m !== ''));
        $errorCode = isset($body['errorCode']) && is_string($body['errorCode']) ? $body['errorCode'] : null;
        if ($response->successful()) {
            if (($body['status'] ?? null) !== 'ok') {
                throw new FabricaException('A Fábrica de Cálculos respondeu fora do formato esperado.', 'error', $status, $messages, $errorCode);
            }

            return $body;
        }
        $retryAfter = $response->header('Retry-After');
        $retryAfter = is_numeric($retryAfter) ? max(1, (int) $retryAfter) : null;

        throw match (true) {
            $status === 400 => new FabricaException('A Fábrica de Cálculos recusou os dados do cálculo.', 'input', $status, $messages, $errorCode),
            $status === 401 => new FabricaException('A Fábrica de Cálculos recusou a chave de API da plataforma. Avise o administrador.', 'auth', $status, [], $errorCode),
            $status === 403 => new FabricaException('A chave de API da plataforma não tem acesso a este recurso da Fábrica de Cálculos. Avise o administrador.', 'auth', $status, [], $errorCode),
            $status === 413 => new FabricaException('Os dados ou o arquivo passam do tamanho aceito pela Fábrica de Cálculos.', 'input', $status, $messages, $errorCode),
            $status === 422 => new FabricaException('A Fábrica de Cálculos não conseguiu concluir com estes dados.', 'input', $status, $messages, $errorCode),
            $status === 429 => new FabricaException('A cota de cálculos da Fábrica foi atingida neste minuto.', 'quota', $status, $messages, $errorCode, $retryAfter),
            $status === 503 && $errorCode === 'DADOS_INDISPONIVEIS' => new FabricaException('As tabelas da Fábrica de Cálculos ainda não cobrem a data pedida.', 'input', $status, $messages, $errorCode),
            $status >= 500 => new FabricaException('A Fábrica de Cálculos está indisponível no momento.', 'unavailable', $status, $messages, $errorCode),
            default => new FabricaException('A Fábrica de Cálculos respondeu HTTP '.$status.'.', 'error', $status, $messages, $errorCode),
        };
    }
}
