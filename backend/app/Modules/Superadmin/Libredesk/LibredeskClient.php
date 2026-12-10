<?php

namespace App\Modules\Superadmin\Libredesk;

use App\Core\Errors\AppError;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;

/**
 * API de administração do atende.orvya.net (Libredesk v2.10): funções e agentes. Autentica com a chave de API de um
 * agente de lá (`Authorization: token chave:segredo`), que precisa da permissão `users:manage`. As respostas do
 * Libredesk vêm em `{"data": ...}`; os erros, em `{"message": ...}`.
 *
 * Nenhum erro sai como 401: no Orvya, 401 encerra a sessão de quem está no painel.
 */
final class LibredeskClient
{
    public const TIMEOUT = 15;

    public function __construct(private readonly string $url, private readonly string $apiKey) {}

    /** O cliente da configuração (LIBREDESK_URL e LIBREDESK_API_KEY), ou null quando a integração está desligada. */
    public static function fromConfig(): ?self
    {
        $url = config('orvya.libredesk.url');
        $key = config('orvya.libredesk.api_key');

        return is_string($url) && $url !== '' && is_string($key) && $key !== '' ? new self(rtrim($url, '/'), $key) : null;
    }

    /** @return list<string> nomes das funções do Libredesk (Admin, Agent e as criadas lá) */
    public function roles(): array
    {
        $names = array_map(static fn ($r) => (string) ($r['name'] ?? ''), (array) $this->send('GET', '/api/v1/roles'));

        return array_values(array_filter($names, static fn ($n) => $n !== ''));
    }

    /** O agente dono da chave de API: o Orvya nunca o altera. */
    public function self(): array
    {
        return (array) $this->send('GET', '/api/v1/agents/me');
    }

    /** @return list<array<string, mixed>> agentes (sem funções nem equipes; para isso, agent()) */
    public function agents(): array
    {
        return array_values(array_filter((array) $this->send('GET', '/api/v1/agents'), static fn ($a) => is_array($a) && ($a['type'] ?? 'agent') === 'agent'));
    }

    /** O agente com funções e equipes, ou null quando não existe mais (excluído no Libredesk). */
    public function agent(int $id): ?array
    {
        $agent = $this->send('GET', "/api/v1/agents/$id", null, true);

        return is_array($agent) && ($agent['type'] ?? 'agent') === 'agent' ? $agent : null;
    }

    /** @param array<string, mixed> $body */
    public function createAgent(array $body): array
    {
        return (array) $this->send('POST', '/api/v1/agents', $body);
    }

    /**
     * O PUT do Libredesk substitui tudo: nome, e-mail, funções, equipes (pelos nomes), situação e disponibilidade.
     *
     * @param  array<string, mixed>  $body
     */
    public function updateAgent(int $id, array $body): array
    {
        return (array) $this->send('PUT', "/api/v1/agents/$id", $body);
    }

    private function send(string $method, string $path, ?array $body = null, bool $nullOn404 = false): mixed
    {
        try {
            $request = Http::acceptJson()
                ->withHeaders(['Authorization' => 'token '.$this->apiKey])
                ->withUserAgent('Orvya/'.config('orvya.app_version'))
                ->connectTimeout(10)
                ->timeout(self::TIMEOUT);
            $response = $body === null ? $request->send($method, $this->url.$path) : $request->send($method, $this->url.$path, ['json' => $body]);
        } catch (ConnectionException) {
            throw new AppError(503, 'LIBREDESK_UNAVAILABLE', 'O Libredesk não respondeu. A sincronização tenta de novo em instantes.');
        }
        if ($nullOn404 && $response->status() === 404) {
            return null;
        }
        if (! $response->successful()) {
            throw self::error($response);
        }

        return $response->json('data');
    }

    private static function error(Response $response): AppError
    {
        $message = trim((string) ($response->json('message') ?? ''));

        return match (true) {
            $response->status() === 401 || $response->status() === 403 => new AppError(502, 'LIBREDESK_UNAUTHORIZED', 'O Libredesk recusou a chave de API. Confira LIBREDESK_API_KEY e se o agente dela pode gerenciar usuários.'),
            $response->status() >= 500 || $response->status() === 429 => new AppError(503, 'LIBREDESK_UNAVAILABLE', 'O Libredesk está indisponível agora. A sincronização tenta de novo em instantes.'),
            default => new AppError(502, 'LIBREDESK_REJECTED', $message !== '' ? "O Libredesk recusou: $message" : 'O Libredesk recusou o pedido.'),
        };
    }
}
