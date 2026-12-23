<?php

namespace App\Modules\Odsign;

use App\Core\Errors\AppError;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * Cliente da API REST v1 do ODSign (`https://app.odsign.com.br/api/v1`), com o access token OAuth da conexão do
 * escritório (OdsignConnectionService renova antes e repete uma vez depois de um `401`).
 *
 * Segue o checklist de produção da documentação deles: tempo limite generoso na criação (upload e conversão dos
 * arquivos), novas tentativas só em leituras com falha do lado deles ou sem resposta, nunca na criação (a API não tem
 * chave de idempotência), e o token fora de qualquer log. As respostas de erro viram `AppError` com mensagem em
 * português; o `401` deles não pode chegar como `401` à interface, que encerraria a sessão do Orvya.
 */
final class OdsignClient
{
    private const READ_TIMEOUT = 20;

    private const WRITE_TIMEOUT = 60;

    private const CREATE_TIMEOUT = 120;

    public function __construct(private readonly string $token, private readonly ?string $baseUrl = null) {}

    private function url(string $path): string
    {
        return ($this->baseUrl ?? (string) config('orvya.odsign.api_url')).$path;
    }

    private function http(int $timeout): PendingRequest
    {
        return Http::withToken($this->token)
            ->acceptJson()
            ->withUserAgent('Orvya/'.config('orvya.app_version'))
            ->connectTimeout(10)
            ->timeout($timeout);
    }

    /**
     * @param  array{status?: string, from_date?: string, per_page?: int, page?: int}  $query
     * @return array{data: list<array<string, mixed>>, meta: array<string, mixed>}
     */
    public function listEnvelopes(array $query = []): array
    {
        $json = $this->read(fn () => $this->http(self::READ_TIMEOUT)->get($this->url('/envelopes'), array_filter($query, static fn ($v) => $v !== null && $v !== '')));

        return ['data' => array_values(array_filter((array) ($json['data'] ?? []), 'is_array')), 'meta' => (array) ($json['meta'] ?? [])];
    }

    /**
     * `POST /envelopes` (multipart). Sem novas tentativas: repetir uma criação que esgotou o tempo pode duplicar o envelope.
     * Por isso o erro separa o resultado incerto (sem resposta, 5xx, 408, sucesso sem o envelope) da recusa, que repetir não resolve.
     *
     * @param  list<array{name: string, contents: string}>  $fields
     * @param  list<array{contents: string, filename: string, mime: string}>  $files
     * @return array<string, mixed> o envelope criado (`data`)
     */
    public function createEnvelope(array $fields, array $files): array
    {
        $parts = $fields;
        foreach ($files as $file) {
            $parts[] = ['name' => 'files[]', 'contents' => $file['contents'], 'filename' => $file['filename'], 'headers' => ['Content-Type' => $file['mime']]];
        }
        try {
            $response = $this->http(self::CREATE_TIMEOUT)->asMultipart()->post($this->url('/envelopes'), $parts);
        } catch (ConnectionException) {
            throw self::uncertain();
        }
        // O 502 e o 504 vêm do servidor à frente da API, que desiste de esperar com a criação ainda em andamento.
        if ($response->serverError() || $response->status() === 408) {
            throw self::uncertain();
        }

        try {
            $data = $this->data($response);
        } catch (AppError $error) {
            throw $error->errorCode === 'ODSIGN_UNAVAILABLE' ? self::rejected($response) : $error;
        }
        // Sucesso sem os dados do envelope (página do servidor da frente, corpo vazio): a criação pode ter acontecido.
        if (($data['id'] ?? '') === '') {
            throw self::uncertain();
        }

        return $data;
    }

    private static function uncertain(): AppError
    {
        return new AppError(504, 'ODSIGN_TIMEOUT', 'O ODSign não respondeu a tempo. O envelope pode ter sido criado: atualize a lista antes de enviar de novo, para não duplicar.');
    }

    /** Criação recusada sem pendências por campo (400, 409, 413…). */
    private static function rejected(Response $response): AppError
    {
        if ($response->status() === 413) {
            $message = 'O ODSign recusou o envio porque os arquivos são grandes demais. Reduza os arquivos ou divida-os em mais de um envelope.';

            return new AppError(422, 'ODSIGN_REJECTED', $message, ['fieldErrors' => [['path' => 'documents', 'message' => $message]]]);
        }
        $reason = self::message($response->json());

        return new AppError(422, 'ODSIGN_REJECTED', 'O ODSign recusou o envio'.($reason !== null ? ": $reason" : '. Confira os documentos e os destinatários antes de enviar de novo.'));
    }

    /** `GET /account`: conta, usuário, plano, limites e uso do mês e formas disponíveis. @return array<string, mixed> */
    public function account(): array
    {
        return (array) ($this->read(fn () => $this->http(self::READ_TIMEOUT)->get($this->url('/account')))['data'] ?? []);
    }

    /** @return array<string, mixed> */
    public function getEnvelope(string $id): array
    {
        return (array) ($this->read(fn () => $this->http(self::READ_TIMEOUT)->get($this->url('/envelopes/'.rawurlencode($id))))['data'] ?? []);
    }

    /** @return array<string, mixed> o envelope atualizado */
    public function send(string $id): array
    {
        return $this->data($this->write(fn () => $this->http(self::WRITE_TIMEOUT)->post($this->url('/envelopes/'.rawurlencode($id).'/send'))));
    }

    public function resend(string $id): string
    {
        $response = $this->write(fn () => $this->http(self::WRITE_TIMEOUT)->post($this->url('/envelopes/'.rawurlencode($id).'/resend')));
        $json = $this->json($response);

        return is_string($json['message'] ?? null) ? $json['message'] : 'Reenviado.';
    }

    /** @return array<string, mixed> o envelope anulado */
    public function void(string $id, string $reason): array
    {
        return $this->data($this->write(fn () => $this->http(self::WRITE_TIMEOUT)->post($this->url('/envelopes/'.rawurlencode($id).'/void'), ['reason' => $reason])));
    }

    /** @return list<array<string, mixed>> */
    public function auditEvents(string $id): array
    {
        $json = $this->read(fn () => $this->http(self::READ_TIMEOUT)->get($this->url('/envelopes/'.rawurlencode($id).'/audit-events')));

        return array_values(array_filter((array) ($json['data'] ?? []), 'is_array'));
    }

    /** @return array{body: string, contentType: string, fileName: ?string} */
    public function download(string $id, string $kind): array
    {
        $response = $this->perform(fn () => $this->http(self::WRITE_TIMEOUT)->accept('*/*')->get($this->url('/envelopes/'.rawurlencode($id).'/documents/'.rawurlencode($kind))));

        return [
            'body' => $response->body(),
            'contentType' => (string) ($response->header('Content-Type') ?: 'application/octet-stream'),
            'fileName' => self::fileName((string) $response->header('Content-Disposition')),
        ];
    }

    /** Nome do arquivo em `Content-Disposition` (`filename*=UTF-8''...` tem prioridade sobre `filename="..."`). */
    public static function fileName(string $disposition): ?string
    {
        if (preg_match("/filename\\*\\s*=\\s*UTF-8''([^;]+)/i", $disposition, $m)) {
            $name = rawurldecode(trim($m[1], " \"'"));
        } elseif (preg_match('/filename\s*=\s*"([^"]+)"/i', $disposition, $m) || preg_match('/filename\s*=\s*([^;]+)/i', $disposition, $m)) {
            $name = trim($m[1], " \"'");
        } else {
            return null;
        }
        $name = basename(str_replace('\\', '/', $name));

        return $name !== '' ? $name : null;
    }

    /** Leitura: até 3 tentativas com espera progressiva curta em 5xx ou sem resposta. @return array<string, mixed> */
    private function read(callable $request): array
    {
        return $this->json($this->perform($request, 3));
    }

    private function write(callable $request): Response
    {
        return $this->perform($request, 1);
    }

    private function perform(callable $request, int $attempts = 3): Response
    {
        $last = null;
        for ($attempt = 1; $attempt <= $attempts; $attempt++) {
            try {
                /** @var Response $response */
                $response = $request();
            } catch (ConnectionException $e) {
                $last = $e;
                if ($attempt < $attempts) {
                    usleep(250_000 * $attempt);
                }

                continue;
            }
            if ($response->successful()) {
                return $response;
            }
            if ($response->serverError() && $attempt < $attempts) {
                usleep(250_000 * $attempt);

                continue;
            }
            throw self::error($response);
        }
        throw self::unavailable($last);
    }

    /** @return array<string, mixed> */
    private function data(Response $response): array
    {
        if (! $response->successful()) {
            throw self::error($response);
        }

        return (array) ($this->json($response)['data'] ?? []);
    }

    /** @return array<string, mixed> */
    private function json(Response $response): array
    {
        $json = $response->json();

        return is_array($json) ? $json : [];
    }

    public static function unavailable(?Throwable $cause = null): AppError
    {
        return new AppError(502, 'ODSIGN_UNAVAILABLE', 'O ODSign não respondeu. Tente novamente em instantes.');
    }

    /**
     * Erro da API do ODSign no envelope do Orvya. Os `422` trazem as pendências por campo (`subject`, `files.0`,
     * `recipients.1.email` ou `envelope`), que seguem em `fieldErrors` com o mesmo caminho do formulário do Orvya.
     */
    public static function error(Response $response): AppError
    {
        $json = $response->json();
        $message = self::message($json);
        $status = $response->status();

        $code = is_array($json) && is_string($json['code'] ?? null) ? $json['code'] : null;

        return match (true) {
            // O 401 do ODSign (token vencido ou revogado) nunca chega como 401 à interface, que encerraria a sessão.
            $status === 401 => new AppError(502, 'ODSIGN_UNAUTHORIZED', 'O ODSign recusou o acesso da integração. Um administrador do escritório precisa conectar de novo com o botão Conectar com ODSign.'),
            // Conta ou usuário parados no ODSign: a conexão continua e volta sozinha quando a conta for reativada.
            $status === 403 && in_array($code, ['inactive', 'awaiting_plan'], true) => new AppError(403, 'ODSIGN_ACCOUNT_INACTIVE', $message ?? 'A conta do ODSign está parada no momento.', ['code' => $code]),
            $status === 403 => new AppError(403, 'ODSIGN_FORBIDDEN', $message ?? 'A conta conectada no ODSign não pode fazer esta operação.'),
            $status === 404 => new AppError(404, 'ODSIGN_NOT_FOUND', $message ?? 'Não encontrado no ODSign.'),
            $status === 422 => new AppError(422, 'ODSIGN_VALIDATION', $message ?? 'O ODSign recusou os dados enviados.', ['fieldErrors' => self::fieldErrors($json)]),
            $status === 429 => new AppError(429, 'ODSIGN_RATE_LIMITED', 'O ODSign limitou as requisições da conta por alguns instantes. Tente de novo em '.max(1, (int) ($response->header('Retry-After') ?: 30)).' s.'),
            default => self::unavailable(),
        };
    }

    private static function message(mixed $json): ?string
    {
        return is_array($json) && is_string($json['message'] ?? null) && trim($json['message']) !== '' ? trim($json['message']) : null;
    }

    /** @return list<array{path: string, message: string}> */
    private static function fieldErrors(mixed $json): array
    {
        $out = [];
        foreach ((is_array($json) && is_array($json['errors'] ?? null) ? $json['errors'] : []) as $path => $messages) {
            foreach ((array) $messages as $message) {
                if (is_string($message) && $message !== '') {
                    $out[] = ['path' => (string) $path, 'message' => $message];
                }
            }
        }

        return $out;
    }
}
