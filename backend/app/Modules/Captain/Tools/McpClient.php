<?php

namespace App\Modules\Captain\Tools;

use App\Core\Support\Crypto;
use App\Models\CaptainMcpServer;
use App\Modules\Captain\Knowledge\DocumentSource;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Cliente MCP: lista as ferramentas de um servidor (`tools/list`) e chama uma delas (`tools/call`).
 *
 * O Chatwoot usa o cliente MCP do RubyLLM. Em PHP não há cliente MCP mantido que valha a dependência, e o que se
 * precisa aqui é pequeno: JSON-RPC 2.0 por HTTP (o transporte "streamable HTTP"), três chamadas (`initialize`,
 * `tools/list`, `tools/call`) e o cabeçalho de sessão. É protocolo que o Orvya já fala do outro lado, em
 * `App\Modules\SupportMcp`.
 *
 * Fora desta primeira entrega: OAuth. Um servidor com OAuth precisa do fluxo de autorização e da rota de retorno, e a
 * Etapa 2 tirou os fluxos OAuth do Assistente de propósito. Servidor com token ou sem autenticação funciona.
 */
class McpClient
{
    public const PROTOCOL = '2025-06-18';

    public const TIMEOUT = 20;

    public const MAX_RESPONSE = 256 * 1024;

    /** Teto de ferramentas lidas de um servidor. */
    public const MAX_TOOLS = 100;

    /** Cabeçalhos que o cliente põe por último: um token com um destes nomes os substituiria. */
    public const RESERVED_HEADERS = ['host', 'content-length', 'content-type', 'accept', 'mcp-session-id', 'mcp-protocol-version'];

    /**
     * As ferramentas que o servidor oferece.
     *
     * @return list<array{name: string, description: string, inputSchema: array<string, mixed>, readOnly: bool}>
     */
    public function tools(CaptainMcpServer $server): array
    {
        $session = $this->initialize($server);
        $result = $this->rpc($server, 'tools/list', [], $session);
        $tools = is_array($result['tools'] ?? null) ? $result['tools'] : [];
        $out = [];
        foreach (array_slice($tools, 0, self::MAX_TOOLS) as $tool) {
            if (! is_array($tool) || ! is_string($tool['name'] ?? null) || $tool['name'] === '') {
                continue;
            }
            $hints = is_array($tool['annotations'] ?? null) ? $tool['annotations'] : [];
            $out[] = [
                'name' => mb_substr($tool['name'], 0, 120),
                'description' => mb_substr((string) ($tool['description'] ?? ''), 0, 2_000),
                'inputSchema' => is_array($tool['inputSchema'] ?? null) ? $tool['inputSchema'] : ['type' => 'object', 'properties' => new \stdClass],
                'readOnly' => ($hints['readOnlyHint'] ?? false) === true,
            ];
        }

        return $out;
    }

    /**
     * Chama uma ferramenta e devolve o que o servidor respondeu, em texto.
     *
     * @param  array<string, mixed>  $arguments
     * @return array<string, mixed>
     */
    public function call(CaptainMcpServer $server, string $tool, array $arguments): array
    {
        $session = $this->initialize($server);
        $result = $this->rpc($server, 'tools/call', ['name' => $tool, 'arguments' => $arguments === [] ? new \stdClass : $arguments], $session);
        $text = [];
        foreach (is_array($result['content'] ?? null) ? $result['content'] : [] as $part) {
            if (is_array($part) && ($part['type'] ?? '') === 'text' && is_string($part['text'] ?? null)) {
                $text[] = $part['text'];
            }
        }
        $joined = mb_substr(implode("\n", $text), 0, 20_000);

        return ($result['isError'] ?? false) === true
            ? ['erro' => $joined !== '' ? $joined : 'A ferramenta externa respondeu com erro.']
            : ['ok' => true, 'resposta' => $joined];
    }

    /** `initialize` abre a sessão; o servidor pode devolver um id de sessão que as chamadas seguintes repetem. */
    private function initialize(CaptainMcpServer $server): ?string
    {
        $response = $this->post($server, [
            'jsonrpc' => '2.0',
            'id' => 1,
            'method' => 'initialize',
            'params' => [
                'protocolVersion' => self::PROTOCOL,
                'capabilities' => new \stdClass,
                'clientInfo' => ['name' => 'Orvya-Assistente', 'version' => '1.0'],
            ],
        ], null);

        return $response['session'];
    }

    /**
     * @param  array<string, mixed>  $params
     * @return array<string, mixed>
     */
    private function rpc(CaptainMcpServer $server, string $method, array $params, ?string $session): array
    {
        $response = $this->post($server, [
            'jsonrpc' => '2.0',
            'id' => 2,
            'method' => $method,
            'params' => $params === [] ? new \stdClass : $params,
        ], $session);
        $body = $response['body'];
        if (is_array($body['error'] ?? null)) {
            throw new McpException((string) ($body['error']['message'] ?? 'O servidor respondeu com erro.'));
        }

        return is_array($body['result'] ?? null) ? $body['result'] : [];
    }

    /**
     * @param  array<string, mixed>  $payload
     * @return array{body: array<string, mixed>, session: ?string}
     */
    private function post(CaptainMcpServer $server, array $payload, ?string $session): array
    {
        self::assertUrl($server->url);
        $headers = [
            'Content-Type' => 'application/json',
            // O transporte permite responder em JSON ou em SSE: aceitamos os dois e lemos o que vier.
            'Accept' => 'application/json, text/event-stream',
            'MCP-Protocol-Version' => self::PROTOCOL,
        ];
        if ($session !== null) {
            $headers['Mcp-Session-Id'] = $session;
        }
        $token = $server->tokenEnc !== null ? Crypto::decrypt($server->tokenEnc) : '';
        if ($server->authType === 'token' && $token !== '') {
            $name = trim((string) ($server->authHeader ?? ''));
            $headers[$name !== '' ? $name : 'Authorization'] = $name !== '' ? $token : 'Bearer '.$token;
        }
        try {
            $r = Http::timeout(self::TIMEOUT)->withHeaders($headers)
                ->withOptions(['allow_redirects' => false])
                ->withBody((string) json_encode($payload, JSON_UNESCAPED_UNICODE), 'application/json')
                ->post($server->url);
        } catch (Throwable $e) {
            Log::warning('Assistente: o servidor de ferramentas não respondeu', ['servidor' => $server->id, 'mensagem' => $e->getMessage()]);
            throw new McpException('Não foi possível falar com o servidor. Confira o endereço e se ele está no ar.');
        }
        if ($r->status() === 401 || $r->status() === 403) {
            throw new McpException('O servidor recusou as credenciais.', credentials: true);
        }
        if (! $r->successful()) {
            Log::warning('Assistente: o servidor de ferramentas respondeu com erro', ['servidor' => $server->id, 'status' => $r->status()]);
            throw new McpException(match (true) {
                in_array($r->status(), [404, 410], true) => 'O servidor não atende nesse endereço. Confira o endereço.',
                $r->serverError() => 'O servidor está com problema agora. Tente de novo mais tarde.',
                default => 'O servidor não aceitou a conexão. Confira o endereço e a autenticação.',
            });
        }

        return [
            'body' => self::decode(substr($r->body(), 0, self::MAX_RESPONSE)),
            'session' => $r->header('Mcp-Session-Id') ?: $session,
        ];
    }

    /** A resposta pode vir como JSON ou como um evento SSE (`data: {...}`). @return array<string, mixed> */
    private static function decode(string $raw): array
    {
        $body = trim($raw);
        if ($body === '') {
            return [];
        }
        if (! str_starts_with($body, '{') && ! str_starts_with($body, '[')) {
            foreach (explode("\n", $body) as $line) {
                if (str_starts_with($line, 'data:')) {
                    $decoded = json_decode(trim(substr($line, 5)), true);
                    if (is_array($decoded)) {
                        return $decoded;
                    }
                }
            }

            throw new McpException('O servidor respondeu em um formato que o Orvya não entende.');
        }
        $decoded = json_decode($body, true);
        if (! is_array($decoded)) {
            throw new McpException('O servidor respondeu em um formato que o Orvya não entende.');
        }

        return $decoded;
    }

    public static function reservedHeader(string $name): bool
    {
        return in_array(strtolower(trim($name)), self::RESERVED_HEADERS, true);
    }

    /** Mesma regra das ferramentas próprias: só https e só endereço público. */
    public static function assertUrl(string $url): void
    {
        if (! str_starts_with(strtolower($url), 'https://')) {
            throw new McpException('O endereço do servidor precisa começar com https://.');
        }
        try {
            DocumentSource::assertPublicHttpUrl($url);
        } catch (Throwable) {
            throw new McpException('Informe o endereço público do servidor.');
        }
    }
}
