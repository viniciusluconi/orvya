<?php

namespace App\Modules\Captain\Office;

use Anthropic\Client;
use Anthropic\Core\Exceptions\APIConnectionException;
use Anthropic\Core\Exceptions\APIStatusException;
use Anthropic\Core\Exceptions\AuthenticationException;
use Anthropic\Core\Exceptions\PermissionDeniedException;
use Anthropic\Core\Exceptions\RateLimitException;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * {@see OfficeLlm} de verdade: Messages API pelo SDK da Anthropic (Captain e Claude) e a API Responses do ChatGPT
 * (Sign in with ChatGPT) pelo cliente HTTP. Uma nova tentativa em falha transitória (5xx, sobrecarga, rede).
 */
class OfficeLlmClient implements OfficeLlm
{
    private const MAX_TURNS = 8;

    public function run(array $credential, string $model, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000): array
    {
        return $credential['provider'] === 'CHATGPT'
            ? $this->chatgpt($credential, $model, $system, $messages, $tools, $execute, $maxTokens)
            : $this->anthropic((string) ($credential['apiKey'] ?? ''), $model, $system, $messages, $tools, $execute, $maxTokens);
    }

    public function validateClaudeKey(string $key): bool
    {
        try {
            $r = Http::timeout(15)->withHeaders(['x-api-key' => $key, 'anthropic-version' => '2023-06-01'])->get('https://api.anthropic.com/v1/models', ['limit' => 1]);
        } catch (ConnectionException) {
            throw new OfficeLlmException('UPSTREAM', 'Não foi possível falar com a Anthropic para conferir a chave. Tente de novo.');
        }
        if ($r->status() === 401 || $r->status() === 403) {
            return false;
        }
        if (! $r->successful()) {
            throw new OfficeLlmException('UPSTREAM', 'A Anthropic não conferiu a chave agora (HTTP '.$r->status().'). Tente de novo.');
        }

        return true;
    }

    /** @return array<string, mixed> */
    private static function decode(mixed $v): array
    {
        $d = json_decode((string) json_encode($v), true);

        return is_array($d) ? $d : [];
    }

    private static function encodeResult(mixed $result): string
    {
        return is_string($result) ? $result : (string) json_encode($result, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }

    /**
     * @param  callable(): mixed  $fn
     */
    private static function retrying(callable $fn): mixed
    {
        try {
            return $fn();
        } catch (OfficeLlmException $e) {
            if ($e->kind !== 'UPSTREAM') {
                throw $e;
            }
            usleep(800_000);

            return $fn();
        }
    }

    /**
     * @param  list<array{role: string, content: string}>  $messages
     * @param  list<array{name: string, description: string, schema: array<string, mixed>}>  $tools
     * @return array{text: string, tools: list<string>, inputTokens: int, outputTokens: int}
     */
    private function anthropic(string $key, string $model, string $system, array $messages, array $tools, ?callable $execute, int $maxTokens): array
    {
        $client = new Client(apiKey: $key);
        $params = array_map(static fn (array $t) => ['name' => $t['name'], 'description' => $t['description'], 'input_schema' => $t['schema']], $tools);
        $msgs = array_map(static fn (array $m) => ['role' => $m['role'], 'content' => $m['content']], $messages);
        $used = [];
        $in = 0;
        $out = 0;
        for ($turn = 0; $turn < self::MAX_TURNS; $turn++) {
            $args = ['maxTokens' => $maxTokens, 'messages' => $msgs, 'model' => $model, 'system' => $system, 'thinking' => ['type' => 'adaptive']];
            if ($params !== []) {
                $args['tools'] = $params;
            }
            $res = self::decode(self::retrying(static function () use ($client, $args) {
                try {
                    return $client->messages->create(...$args);
                } catch (AuthenticationException|PermissionDeniedException) {
                    throw new OfficeLlmException('AUTH', 'A chave da API da Anthropic foi recusada. Revise a conta de IA em Configurações › Captain.');
                } catch (RateLimitException) {
                    throw new OfficeLlmException('LIMIT', 'A conta da Anthropic atingiu o limite de uso. Tente mais tarde ou revise os limites no Console da Anthropic.');
                } catch (APIStatusException $e) {
                    throw new OfficeLlmException(($e->status ?? 500) >= 500 ? 'UPSTREAM' : 'REQUEST', 'A Anthropic recusou o pedido (HTTP '.($e->status ?? '?').').');
                } catch (APIConnectionException) {
                    throw new OfficeLlmException('UPSTREAM', 'Não foi possível falar com a Anthropic. Tente de novo.');
                }
            }));
            $in += (int) ($res['usage']['input_tokens'] ?? 0);
            $out += (int) ($res['usage']['output_tokens'] ?? 0);
            $content = is_array($res['content'] ?? null) ? $res['content'] : [];
            $calls = array_values(array_filter($content, static fn ($b) => is_array($b) && ($b['type'] ?? null) === 'tool_use'));
            if (($res['stop_reason'] ?? null) !== 'tool_use' || $calls === [] || $execute === null) {
                $text = implode('', array_map(static fn ($b) => is_array($b) && ($b['type'] ?? null) === 'text' ? (string) ($b['text'] ?? '') : '', $content));
                if (($res['stop_reason'] ?? null) === 'refusal' && trim($text) === '') {
                    $text = 'O Captain não pode ajudar com este pedido.';
                }

                return ['text' => trim($text), 'tools' => $used, 'inputTokens' => $in, 'outputTokens' => $out];
            }
            $msgs[] = ['role' => 'assistant', 'content' => $content];
            $results = [];
            foreach ($calls as $c) {
                $used[] = (string) $c['name'];
                try {
                    $result = self::encodeResult($execute((string) $c['name'], is_array($c['input'] ?? null) ? $c['input'] : []));
                    $results[] = ['type' => 'tool_result', 'tool_use_id' => $c['id'], 'content' => $result];
                } catch (Throwable $t) {
                    $results[] = ['type' => 'tool_result', 'tool_use_id' => $c['id'], 'content' => 'Erro: '.$t->getMessage(), 'is_error' => true];
                }
            }
            $msgs[] = ['role' => 'user', 'content' => $results];
        }

        throw new OfficeLlmException('UPSTREAM', 'O Captain usou ferramentas demais nesta pergunta. Reformule de forma mais específica.');
    }

    /**
     * @param  array{provider: string, accessToken?: string, accountId?: string|null}  $cred
     * @param  list<array{role: string, content: string}>  $messages
     * @param  list<array{name: string, description: string, schema: array<string, mixed>}>  $tools
     * @return array{text: string, tools: list<string>, inputTokens: int, outputTokens: int}
     */
    private function chatgpt(array $cred, string $model, string $system, array $messages, array $tools, ?callable $execute, int $maxTokens): array
    {
        $input = array_map(static fn (array $m) => [
            'role' => $m['role'],
            'content' => [['type' => $m['role'] === 'assistant' ? 'output_text' : 'input_text', 'text' => $m['content']]],
        ], $messages);
        $fns = array_map(static fn (array $t) => ['type' => 'function', 'name' => $t['name'], 'description' => $t['description'], 'parameters' => $t['schema'], 'strict' => false], $tools);
        $used = [];
        $in = 0;
        $out = 0;
        for ($turn = 0; $turn < self::MAX_TURNS; $turn++) {
            $body = ['model' => $model, 'instructions' => $system, 'input' => $input, 'store' => false, 'stream' => true, 'max_output_tokens' => $maxTokens];
            if ($fns !== []) {
                $body['tools'] = $fns;
                $body['tool_choice'] = 'auto';
            }
            $res = self::retrying(fn () => $this->responsesCall($cred, $body));
            $in += (int) ($res['usage']['input_tokens'] ?? 0);
            $out += (int) ($res['usage']['output_tokens'] ?? 0);
            $output = is_array($res['output'] ?? null) ? $res['output'] : [];
            $calls = array_values(array_filter($output, static fn ($o) => is_array($o) && ($o['type'] ?? null) === 'function_call'));
            if ($calls === [] || $execute === null) {
                $text = '';
                foreach ($output as $o) {
                    if (is_array($o) && ($o['type'] ?? null) === 'message') {
                        foreach ((array) ($o['content'] ?? []) as $c) {
                            if (is_array($c) && ($c['type'] ?? null) === 'output_text') {
                                $text .= (string) ($c['text'] ?? '');
                            }
                        }
                    }
                }

                return ['text' => trim($text), 'tools' => $used, 'inputTokens' => $in, 'outputTokens' => $out];
            }
            foreach ($calls as $c) {
                $used[] = (string) $c['name'];
                $input[] = ['type' => 'function_call', 'call_id' => $c['call_id'], 'name' => $c['name'], 'arguments' => (string) ($c['arguments'] ?? '{}')];
                $args = json_decode((string) ($c['arguments'] ?? '{}'), true);
                try {
                    $result = self::encodeResult($execute((string) $c['name'], is_array($args) ? $args : []));
                } catch (Throwable $t) {
                    $result = 'Erro: '.$t->getMessage();
                }
                $input[] = ['type' => 'function_call_output', 'call_id' => $c['call_id'], 'output' => $result];
            }
        }

        throw new OfficeLlmException('UPSTREAM', 'O Captain usou ferramentas demais nesta pergunta. Reformule de forma mais específica.');
    }

    /**
     * Uma chamada à API Responses do plano ChatGPT. A resposta vem em eventos (SSE) e o objeto final está em
     * `response.completed`; uma resposta JSON comum também é aceita.
     *
     * @param  array{accessToken?: string, accountId?: string|null}  $cred
     * @param  array<string, mixed>  $body
     * @return array<string, mixed>
     */
    private function responsesCall(array $cred, array $body): array
    {
        $headers = ['Accept' => 'text/event-stream', 'originator' => 'orvya'];
        if (! empty($cred['accountId'])) {
            $headers['ChatGPT-Account-Id'] = (string) $cred['accountId'];
        }
        try {
            $r = Http::timeout(180)->withToken((string) ($cred['accessToken'] ?? ''))->withHeaders($headers)->post((string) config('orvya.captain.chatgpt_api_url'), $body);
        } catch (ConnectionException) {
            throw new OfficeLlmException('UPSTREAM', 'Não foi possível falar com o ChatGPT. Tente de novo.');
        }
        self::chatgptStatus($r);
        $raw = $r->body();
        if (str_contains((string) $r->header('Content-Type'), 'event-stream') || str_starts_with(ltrim($raw), 'event:') || str_starts_with(ltrim($raw), 'data:')) {
            foreach (preg_split('/\r?\n/', $raw) ?: [] as $line) {
                if (! str_starts_with($line, 'data:')) {
                    continue;
                }
                $e = json_decode(trim(substr($line, 5)), true);
                if (! is_array($e)) {
                    continue;
                }
                if (in_array($e['type'] ?? null, ['response.completed', 'response.incomplete'], true) && is_array($e['response'] ?? null)) {
                    return $e['response'];
                }
                if (in_array($e['type'] ?? null, ['response.failed', 'error'], true)) {
                    $msg = $e['response']['error']['message'] ?? $e['error']['message'] ?? $e['message'] ?? 'falha';
                    throw new OfficeLlmException(str_contains(strtolower((string) $msg), 'limit') ? 'LIMIT' : 'UPSTREAM', 'O ChatGPT não respondeu: '.$msg);
                }
            }

            throw new OfficeLlmException('UPSTREAM', 'O ChatGPT encerrou a resposta antes do fim. Tente de novo.');
        }
        $json = $r->json();

        return is_array($json) ? $json : throw new OfficeLlmException('UPSTREAM', 'Resposta inesperada do ChatGPT.');
    }

    private static function chatgptStatus(Response $r): void
    {
        if ($r->status() === 401 || $r->status() === 403) {
            throw new OfficeLlmException('AUTH', 'A conexão com o ChatGPT expirou ou foi revogada. Reconecte em Configurações › Captain.');
        }
        if ($r->status() === 429) {
            throw new OfficeLlmException('LIMIT', 'O plano do ChatGPT atingiu o limite de uso. Tente mais tarde.');
        }
        if ($r->status() >= 500) {
            throw new OfficeLlmException('UPSTREAM', 'O ChatGPT está indisponível agora (HTTP '.$r->status().').');
        }
        if (! $r->successful()) {
            throw new OfficeLlmException('REQUEST', 'O ChatGPT recusou o pedido (HTTP '.$r->status().').');
        }
    }
}
