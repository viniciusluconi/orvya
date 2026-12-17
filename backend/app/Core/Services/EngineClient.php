<?php

namespace App\Core\Services;

use App\Core\Errors\AppError;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

/**
 * Cliente do serviço especializado em Node (services/engine): geração de PDF e DOCX, imagens, OCR e conectores judiciais.
 * O serviço não acessa regras de negócio de escritório: recebe dados prontos e devolve o resultado.
 */
class EngineClient
{
    private function request(int $timeout): PendingRequest
    {
        return Http::baseUrl((string) config('orvya.engine.url'))
            ->withToken((string) config('orvya.engine.token'))
            ->acceptJson()
            ->connectTimeout(5)
            ->timeout($timeout);
    }

    /** Chamada que devolve JSON. @param array<string, mixed> $payload @return mixed */
    public function json(string $path, array $payload = [], int $timeout = 120): mixed
    {
        return $this->send($path, $payload, $timeout)->json();
    }

    /** Chamada que devolve o corpo binário (PDF, DOCX, imagem). @param array<string, mixed> $payload */
    public function binary(string $path, array $payload = [], int $timeout = 120): string
    {
        return $this->send($path, $payload, $timeout)->body();
    }

    /** Resposta inteira (corpo e cabeçalhos), para arquivos com nome e tipo informados pelo engine. @param array<string, mixed> $payload */
    public function response(string $path, array $payload = [], int $timeout = 120): Response
    {
        return $this->send($path, $payload, $timeout);
    }

    /** @param array<string, mixed> $payload */
    private function send(string $path, array $payload, int $timeout): Response
    {
        try {
            $response = $this->request($timeout)->post($path, $payload === [] ? new \stdClass : $payload);
        } catch (ConnectionException $e) {
            throw new AppError(503, 'ENGINE_UNAVAILABLE', 'Serviço de processamento indisponível. Tente novamente em instantes.');
        }
        if ($response->successful()) {
            return $response;
        }
        $error = $response->json('error');
        if (is_array($error) && isset($error['code'], $error['message'])) {
            throw new AppError($response->status(), (string) $error['code'], (string) $error['message'], isset($error['details']) && is_array($error['details']) ? $error['details'] : null);
        }
        throw new AppError(502, 'UPSTREAM_ERROR', 'Falha no serviço de processamento.');
    }
}
