<?php

namespace App\Modules\Email;

use App\Core\Errors\AppError;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

/**
 * Cliente da Mail API da Hostinger (Agentic Mail, `https://api.mail.hostinger.com/api/v1`), com o token de API da
 * caixa (hPanel › E-mails › Agentic mail › API). Não é o token da API da conta (developers.hostinger.com): um não vale
 * no outro.
 *
 * O envio (`POST /mailboxes/{id}/send`) responde `204` quando aceita a mensagem; a falha de entrega volta depois como
 * devolução na própria caixa (InboxSync). Sem novas tentativas no envio: a API não tem chave de idempotência e repetir
 * uma chamada que esgotou o tempo pode duplicar o e-mail. `ConnectionException` antes da resposta é o único caso em
 * que a mensagem com certeza não saiu (MailApiTransportException::$notSent).
 */
final class HostingerMailClient
{
    public const BASE_URL = 'https://api.mail.hostinger.com/api/v1';

    private const READ_TIMEOUT = 20;

    private const SEND_TIMEOUT = 30;

    public function __construct(private readonly string $token, private readonly ?string $baseUrl = null) {}

    private function url(string $path): string
    {
        return ($this->baseUrl ?? self::BASE_URL).$path;
    }

    private function http(int $timeout): PendingRequest
    {
        return Http::withToken($this->token)
            ->acceptJson()
            ->withUserAgent('Orvya/'.config('orvya.app_version'))
            ->connectTimeout(8)
            ->timeout($timeout);
    }

    /** `GET /me`: pedido de e-mail e caixas que o token gerencia. @return array{orderResourceId: string|null, mailboxes: list<array{resourceId: string, address: string}>} */
    public function me(): array
    {
        $data = $this->read(fn () => $this->http(self::READ_TIMEOUT)->get($this->url('/me')));

        return [
            'orderResourceId' => is_string($data['orderResourceId'] ?? null) ? $data['orderResourceId'] : null,
            'mailboxes' => array_values(array_filter(array_map(static fn ($m) => is_array($m) && isset($m['resourceId'], $m['address']) ? ['resourceId' => (string) $m['resourceId'], 'address' => (string) $m['address']] : null, (array) ($data['mailboxes'] ?? [])))),
        ];
    }

    /**
     * `POST /mailboxes/{id}/send`.
     *
     * @param  array{to?: list<string>, cc?: list<string>, bcc?: list<string>, displayName?: string, subject?: string, text?: string, html?: string, attachments?: list<array{filename: string, content: string, contentType?: string, cid?: string, encoding?: string}>}  $message
     */
    public function send(string $mailboxId, array $message): void
    {
        try {
            $response = $this->http(self::SEND_TIMEOUT)->post($this->url('/mailboxes/'.rawurlencode($mailboxId).'/send'), $message);
        } catch (ConnectionException $e) {
            // Sem resposta: pode ter sido a conexão (não saiu) ou o tempo de resposta (pode ter saído).
            $notSent = (bool) preg_match('/cURL error (6|7)\b|Connection timed out|Could not resolve|Failed to connect|Connection refused/i', $e->getMessage());
            throw new MailApiTransportException('A API de e-mail da Hostinger não respondeu: '.$e->getMessage(), $notSent);
        }
        if ($response->successful()) {
            return;
        }
        $code = (string) ($response->json('code') ?? '');
        $message = self::errorText($response);
        // 429 e 5xx antes de aceitar: a mensagem não saiu e pode ir pelo SMTP de reserva.
        throw new MailApiTransportException("Hostinger recusou o envio ({$response->status()}".($code !== '' ? ", $code" : '')."): $message", $response->status() === 429 || $response->serverError(), $response->status());
    }

    /**
     * `GET /mailboxes/{id}/folders/{folder}/messages`, do mais novo para o mais antigo.
     *
     * @return list<array<string, mixed>>
     */
    public function listMessages(string $mailboxId, string $folder = 'INBOX', int $page = 1, int $perPage = 50): array
    {
        $data = $this->read(fn () => $this->http(self::READ_TIMEOUT)->get($this->url('/mailboxes/'.rawurlencode($mailboxId).'/folders/'.rawurlencode($folder).'/messages'), ['page' => $page, 'perPage' => $perPage]));

        return array_values(array_filter((array) $data, 'is_array'));
    }

    /** Código-fonte RFC 822 da mensagem (cabeçalhos e partes, inclusive o relatório de entrega das devoluções). */
    public function source(string $mailboxId, int $uid, string $folder = 'INBOX'): string
    {
        try {
            $response = $this->http(self::READ_TIMEOUT)->accept('*/*')->get($this->url('/mailboxes/'.rawurlencode($mailboxId).'/folders/'.rawurlencode($folder).'/messages/'.$uid.'/source'));
        } catch (ConnectionException $e) {
            throw new AppError(504, 'MAIL_API_TIMEOUT', 'A API de e-mail da Hostinger não respondeu.');
        }
        if (! $response->successful()) {
            throw new AppError(502, 'MAIL_API_ERROR', 'Hostinger: '.self::errorText($response));
        }

        return $response->body();
    }

    /** Marca como lida uma mensagem. */
    public function markSeen(string $mailboxId, int $uid, string $folder = 'INBOX'): void
    {
        $this->read(fn () => $this->http(self::READ_TIMEOUT)->patch($this->url('/mailboxes/'.rawurlencode($mailboxId).'/folders/'.rawurlencode($folder).'/messages/'.$uid), ['addFlags' => ['\\Seen']]), true);
    }

    /** @return list<array<string, mixed>> */
    public function listWebhooks(string $mailboxId): array
    {
        $data = $this->read(fn () => $this->http(self::READ_TIMEOUT)->get($this->url('/mailboxes/'.rawurlencode($mailboxId).'/webhooks')));

        return array_values(array_filter((array) $data, 'is_array'));
    }

    /** Cria o webhook de mensagem recebida. @return array<string, mixed> (com `id` e `secret`) */
    public function createWebhook(string $mailboxId, string $url, string $name): array
    {
        return $this->read(fn () => $this->http(self::READ_TIMEOUT)->post($this->url('/mailboxes/'.rawurlencode($mailboxId).'/webhooks'), [
            'name' => $name, 'events' => ['message.received'], 'url' => $url, 'description' => 'Devoluções dos e-mails do Orvya', 'status' => 'active',
        ]));
    }

    public function deleteWebhook(string $mailboxId, string $webhookId): void
    {
        $this->read(fn () => $this->http(self::READ_TIMEOUT)->delete($this->url('/mailboxes/'.rawurlencode($mailboxId).'/webhooks/'.rawurlencode($webhookId))), true);
    }

    /** @return array<string, mixed> com o novo `secret` */
    public function regenerateWebhookSecret(string $mailboxId, string $webhookId): array
    {
        return $this->read(fn () => $this->http(self::READ_TIMEOUT)->post($this->url('/mailboxes/'.rawurlencode($mailboxId).'/webhooks/'.rawurlencode($webhookId).'/regenerate-secret')));
    }

    /** Uso da caixa (armazenamento e número de mensagens). @return array<string, mixed> */
    public function quota(string $mailboxId): array
    {
        return $this->read(fn () => $this->http(self::READ_TIMEOUT)->get($this->url('/mailboxes/'.rawurlencode($mailboxId).'/quota')));
    }

    /** @return array<string, mixed> o `data` da resposta (ou o corpo inteiro, quando não há `data`) */
    private function read(callable $call, bool $allowEmpty = false): array
    {
        try {
            /** @var Response $response */
            $response = $call();
        } catch (ConnectionException) {
            throw new AppError(504, 'MAIL_API_TIMEOUT', 'A API de e-mail da Hostinger não respondeu. Tente de novo em instantes.');
        }
        if ($response->status() === 401 || $response->status() === 403) {
            throw new AppError(422, 'MAIL_API_UNAUTHORIZED', 'A Hostinger recusou o token da API de e-mail. Gere um novo em hPanel › E-mails › Agentic mail › API, com acesso à caixa e às ações SMTP/IMAP e webhooks.');
        }
        if (! $response->successful()) {
            throw new AppError($response->status() === 404 ? 404 : 502, 'MAIL_API_ERROR', 'Hostinger: '.self::errorText($response));
        }
        if ($allowEmpty && trim($response->body()) === '') {
            return [];
        }
        $json = $response->json();
        if (! is_array($json)) {
            return [];
        }

        return is_array($json['data'] ?? null) ? $json['data'] : $json;
    }

    private static function errorText(Response $response): string
    {
        $error = $response->json('error') ?? $response->json('message');

        return is_string($error) && $error !== '' ? mb_substr($error, 0, 300) : 'erro '.$response->status();
    }
}
