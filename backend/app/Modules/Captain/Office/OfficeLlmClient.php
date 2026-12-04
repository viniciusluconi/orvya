<?php

namespace App\Modules\Captain\Office;

use Anthropic\Client;
use Anthropic\Core\Exceptions\APIConnectionException;
use Anthropic\Core\Exceptions\APIStatusException;
use Anthropic\Core\Exceptions\AuthenticationException;
use Anthropic\Core\Exceptions\PermissionDeniedException;
use Anthropic\Core\Exceptions\RateLimitException;
use Anthropic\Lib\Streaming\MessageAccumulator;
use Anthropic\Messages\RawContentBlockDeltaEvent;
use Anthropic\Messages\RawContentBlockStartEvent;
use Anthropic\Messages\TextDelta;
use Anthropic\Messages\ToolUseBlock;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * {@see OfficeLlm} de verdade: Messages API pelo SDK da Anthropic (Captain e Claude) e a API Responses do ChatGPT
 * (Sign in with ChatGPT) pelo cliente HTTP. Uma nova tentativa em falha transitória (5xx, sobrecarga, rede), desde que
 * nenhum trecho da volta tenha chegado à pessoa (senão o texto sairia repetido).
 *
 * Com `$onEvent` (o chat do Captain), a Messages API vai por streaming (`createStream` e o `MessageAccumulator` do SDK)
 * e a API Responses é lida evento a evento, à medida que chega.
 */
class OfficeLlmClient implements OfficeLlm
{
    private const MAX_TURNS = 8;

    /** @param array<string, mixed> $requestOptions opções do SDK (os testes passam um `transporter` falso) */
    public function __construct(private array $requestOptions = []) {}

    public function run(array $credential, string $model, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000, ?callable $onEvent = null): array
    {
        return $credential['provider'] === 'CHATGPT'
            ? $this->chatgpt($credential, $model, $system, $messages, $tools, $execute, $maxTokens, $onEvent)
            : $this->anthropic((string) ($credential['apiKey'] ?? ''), $model, $system, $messages, $tools, $execute, $maxTokens, $onEvent);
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
     * @param  (callable(): bool)|null  $canRetry  conferido na falha: false quando a volta já mostrou texto à pessoa
     */
    private static function retrying(callable $fn, ?callable $canRetry = null): mixed
    {
        try {
            return $fn();
        } catch (OfficeLlmException $e) {
            if ($e->kind !== 'UPSTREAM' || ($canRetry !== null && ! $canRetry())) {
                throw $e;
            }
            usleep(800_000);

            return $fn();
        }
    }

    /** Erro da Messages API (no pedido ou no meio do stream) como falha do Captain. */
    private static function anthropicError(Throwable $e): OfficeLlmException
    {
        return match (true) {
            $e instanceof OfficeLlmException => $e,
            $e instanceof AuthenticationException, $e instanceof PermissionDeniedException => new OfficeLlmException('AUTH', 'A chave da API da Anthropic foi recusada. Revise a conta de IA em Configurações › Captain.'),
            $e instanceof RateLimitException => new OfficeLlmException('LIMIT', 'A conta da Anthropic atingiu o limite de uso. Tente mais tarde ou revise os limites no Console da Anthropic.'),
            // No meio do stream, o erro chega num evento de uma resposta 200 (sobrecarga, falha interna): vale nova tentativa.
            $e instanceof APIStatusException => new OfficeLlmException((($e->status ?? 500) >= 500 || ($e->status ?? 500) < 400) ? 'UPSTREAM' : 'REQUEST', 'A Anthropic recusou o pedido (HTTP '.($e->status ?? '?').').'),
            $e instanceof APIConnectionException => new OfficeLlmException('UPSTREAM', 'Não foi possível falar com a Anthropic. Tente de novo.'),
            default => new OfficeLlmException('UPSTREAM', 'A resposta da Anthropic veio incompleta. Tente de novo.'),
        };
    }

    /**
     * @param  list<array{role: string, content: string}>  $messages
     * @param  list<array{name: string, description: string, schema: array<string, mixed>}>  $tools
     * @return array{text: string, tools: list<string>, inputTokens: int, outputTokens: int, stopped?: bool}
     */
    private function anthropic(string $key, string $model, string $system, array $messages, array $tools, ?callable $execute, int $maxTokens, ?callable $onEvent): array
    {
        $client = new Client(apiKey: $key, requestOptions: $this->requestOptions !== [] ? $this->requestOptions : null);
        $params = array_map(static fn (array $t) => ['name' => $t['name'], 'description' => $t['description'], 'input_schema' => $t['schema']], $tools);
        $msgs = array_map(static fn (array $m) => ['role' => $m['role'], 'content' => $m['content']], $messages);
        $used = [];
        $in = 0;
        $out = 0;
        $shown = '';
        for ($turn = 0; $turn < self::MAX_TURNS; $turn++) {
            $args = ['maxTokens' => $maxTokens, 'messages' => $msgs, 'model' => $model, 'system' => $system, 'thinking' => ['type' => 'adaptive']];
            if ($params !== []) {
                $args['tools'] = $params;
            }
            $stopped = false;
            if ($onEvent === null) {
                $res = self::decode(self::retrying(static function () use ($client, $args) {
                    try {
                        return $client->messages->create(...$args);
                    } catch (Throwable $e) {
                        throw self::anthropicError($e);
                    }
                }));
            } else {
                $emitted = false;
                $res = self::retrying(function () use ($client, $args, $onEvent, &$emitted, &$stopped, $shown) {
                    return $this->anthropicStream($client, $args, $onEvent, $emitted, $stopped, $shown);
                }, static function () use (&$emitted) {
                    return ! $emitted;
                });
            }
            $in += (int) ($res['usage']['input_tokens'] ?? 0);
            $out += (int) ($res['usage']['output_tokens'] ?? 0);
            $content = is_array($res['content'] ?? null) ? $res['content'] : [];
            $text = implode('', array_map(static fn ($b) => is_array($b) && ($b['type'] ?? null) === 'text' ? (string) ($b['text'] ?? '') : '', $content));
            if ($onEvent !== null && trim($text) !== '') {
                $shown .= ($shown !== '' ? "\n\n" : '').trim($text);
            }
            if ($stopped) {
                return ['text' => trim($shown), 'tools' => $used, 'inputTokens' => $in, 'outputTokens' => $out, 'stopped' => true];
            }
            $calls = array_values(array_filter($content, static fn ($b) => is_array($b) && ($b['type'] ?? null) === 'tool_use'));
            if (($res['stop_reason'] ?? null) !== 'tool_use' || $calls === [] || $execute === null) {
                if (($res['stop_reason'] ?? null) === 'refusal' && trim($text) === '') {
                    $text = 'O Captain não pode ajudar com este pedido.';
                    if ($onEvent !== null) {
                        $onEvent('text', ['text' => ($shown !== '' ? "\n\n" : '').$text]);
                        $shown .= ($shown !== '' ? "\n\n" : '').$text;
                    }
                }

                return ['text' => $onEvent !== null ? trim($shown) : trim($text), 'tools' => $used, 'inputTokens' => $in, 'outputTokens' => $out];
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
     * Uma volta da Messages API por streaming: cada trecho de texto vai para `$onEvent` (com a quebra de parágrafo
     * entre as voltas) e o início de um pedido de ferramenta também. Devolve a mensagem acumulada, como o `create`.
     *
     * @param  array<string, mixed>  $args
     * @return array<string, mixed>
     */
    private function anthropicStream(Client $client, array $args, callable $onEvent, bool &$emitted, bool &$stopped, string $shown): array
    {
        $acc = MessageAccumulator::forMessages();
        $started = false;
        try {
            $stream = $client->messages->createStream(...$args);
            foreach ($stream as $event) {
                $acc->accumulate($event);
                $started = true;
                $signal = null;
                if ($event instanceof RawContentBlockDeltaEvent && $event->delta instanceof TextDelta && $event->delta->text !== '') {
                    $chunk = $event->delta->text;
                    if (! $emitted && $shown !== '') {
                        $chunk = "\n\n".ltrim($chunk);
                    }
                    $emitted = true;
                    $signal = $onEvent('text', ['text' => $chunk]);
                } elseif ($event instanceof RawContentBlockStartEvent && $event->contentBlock instanceof ToolUseBlock) {
                    $signal = $onEvent('tool', ['name' => $event->contentBlock->name]);
                }
                if ($signal === false) {
                    $stopped = true;
                    $stream->close();
                    break;
                }
            }
        } catch (Throwable $e) {
            throw self::anthropicError($e);
        }
        if (! $started) {
            return ['content' => [], 'usage' => []];
        }
        try {
            return self::decode($acc->message());
        } catch (Throwable $e) {
            if ($stopped) {
                return ['content' => [], 'usage' => []];
            }
            throw self::anthropicError($e);
        }
    }

    /**
     * @param  array{provider: string, accessToken?: string, accountId?: string|null}  $cred
     * @param  list<array{role: string, content: string}>  $messages
     * @param  list<array{name: string, description: string, schema: array<string, mixed>}>  $tools
     * @return array{text: string, tools: list<string>, inputTokens: int, outputTokens: int, stopped?: bool}
     */
    private function chatgpt(array $cred, string $model, string $system, array $messages, array $tools, ?callable $execute, int $maxTokens, ?callable $onEvent): array
    {
        // Token do provedor OAuth simulado: não vale na API real e não sai do servidor.
        if (str_starts_with((string) ($cred['accessToken'] ?? ''), SimulatedChatGptProvider::ACCESS_PREFIX)) {
            throw new OfficeLlmException('REQUEST', 'A conexão com o ChatGPT é simulada: o ChatGPT real não responde a ela. Use o Captain ou o Claude, ou configure o client ID aprovado pela OpenAI.');
        }
        $input = array_map(static fn (array $m) => [
            'role' => $m['role'],
            'content' => [['type' => $m['role'] === 'assistant' ? 'output_text' : 'input_text', 'text' => $m['content']]],
        ], $messages);
        $fns = array_map(static fn (array $t) => ['type' => 'function', 'name' => $t['name'], 'description' => $t['description'], 'parameters' => $t['schema'], 'strict' => false], $tools);
        $used = [];
        $in = 0;
        $out = 0;
        $shown = '';
        for ($turn = 0; $turn < self::MAX_TURNS; $turn++) {
            $body = ['model' => $model, 'instructions' => $system, 'input' => $input, 'store' => false, 'stream' => true, 'max_output_tokens' => $maxTokens];
            if ($fns !== []) {
                $body['tools'] = $fns;
                $body['tool_choice'] = 'auto';
            }
            $emitted = false;
            $stopped = false;
            // Closure com referência: `$emitted` e `$stopped` voltam preenchidos (uma arrow function copiaria os valores).
            $res = self::retrying(function () use ($cred, $body, $onEvent, &$emitted, &$stopped, $shown) {
                return $this->responsesCall($cred, $body, $onEvent, $emitted, $stopped, $shown);
            }, static function () use (&$emitted) {
                return ! $emitted;
            });
            $in += (int) ($res['usage']['input_tokens'] ?? 0);
            $out += (int) ($res['usage']['output_tokens'] ?? 0);
            $output = is_array($res['output'] ?? null) ? $res['output'] : [];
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
            // O que a pessoa viu foram os trechos (`partialText`); o objeto final pode não repetir o texto de uma volta com função.
            $streamed = trim((string) ($res['partialText'] ?? ''));
            if ($onEvent !== null && ($streamed !== '' || trim($text) !== '')) {
                $shown .= ($shown !== '' ? "\n\n" : '').($streamed !== '' ? $streamed : trim($text));
            }
            if ($stopped) {
                return ['text' => trim($shown), 'tools' => $used, 'inputTokens' => $in, 'outputTokens' => $out, 'stopped' => true];
            }
            $calls = array_values(array_filter($output, static fn ($o) => is_array($o) && ($o['type'] ?? null) === 'function_call'));
            if ($calls === [] || $execute === null) {
                return ['text' => $onEvent !== null ? trim($shown) : trim($text), 'tools' => $used, 'inputTokens' => $in, 'outputTokens' => $out];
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
     * Uma chamada à API Responses do plano ChatGPT. A resposta vem em eventos (SSE), lidos à medida que chegam: os
     * trechos de texto (`response.output_text.delta`) e o início de uma chamada de função vão para `$onEvent`, e o
     * objeto final está em `response.completed`. Uma resposta JSON comum também é aceita.
     *
     * @param  array{accessToken?: string, accountId?: string|null}  $cred
     * @param  array<string, mixed>  $body
     * @return array<string, mixed>
     */
    private function responsesCall(array $cred, array $body, ?callable $onEvent, bool &$emitted, bool &$stopped, string $shown): array
    {
        $headers = ['Accept' => 'text/event-stream', 'originator' => 'orvya'];
        if (! empty($cred['accountId'])) {
            $headers['ChatGPT-Account-Id'] = (string) $cred['accountId'];
        }
        try {
            $r = Http::timeout(180)->withOptions(['stream' => true])->withToken((string) ($cred['accessToken'] ?? ''))->withHeaders($headers)->post((string) config('orvya.captain.chatgpt_api_url'), $body);
        } catch (ConnectionException) {
            throw new OfficeLlmException('UPSTREAM', 'Não foi possível falar com o ChatGPT. Tente de novo.');
        }
        self::chatgptStatus($r);
        $stream = $r->toPsrResponse()->getBody();
        $buffer = '';
        $sse = null;
        $partial = '';
        try {
            while (true) {
                $eof = $stream->eof();
                $chunk = $eof ? '' : $stream->read(8192);
                $buffer .= $chunk;
                if ($sse === null && ltrim($buffer) !== '') {
                    $sse = str_contains((string) $r->header('Content-Type'), 'event-stream') || str_starts_with(ltrim($buffer), 'event:') || str_starts_with(ltrim($buffer), 'data:');
                }
                if ($sse === true) {
                    while (($pos = strpos($buffer, "\n")) !== false || ($eof && $buffer !== '')) {
                        $line = $pos !== false ? substr($buffer, 0, $pos) : $buffer;
                        $buffer = $pos !== false ? substr($buffer, $pos + 1) : '';
                        $line = rtrim($line, "\r");
                        if (! str_starts_with($line, 'data:')) {
                            continue;
                        }
                        $e = json_decode(trim(substr($line, 5)), true);
                        if (! is_array($e)) {
                            continue;
                        }
                        $type = $e['type'] ?? null;
                        $signal = null;
                        if ($type === 'response.output_text.delta' && is_string($e['delta'] ?? null) && $e['delta'] !== '') {
                            $partial .= $e['delta'];
                            if ($onEvent !== null) {
                                $delta = $e['delta'];
                                if (! $emitted && $shown !== '') {
                                    $delta = "\n\n".ltrim($delta);
                                }
                                $emitted = true;
                                $signal = $onEvent('text', ['text' => $delta]);
                            }
                        } elseif ($type === 'response.output_item.added' && ($e['item']['type'] ?? null) === 'function_call' && $onEvent !== null) {
                            $signal = $onEvent('tool', ['name' => (string) ($e['item']['name'] ?? '')]);
                        } elseif (in_array($type, ['response.completed', 'response.incomplete'], true) && is_array($e['response'] ?? null)) {
                            return $e['response'] + ['partialText' => $partial];
                        } elseif (in_array($type, ['response.failed', 'error'], true)) {
                            $msg = $e['response']['error']['message'] ?? $e['error']['message'] ?? $e['message'] ?? 'falha';
                            throw new OfficeLlmException(str_contains(strtolower((string) $msg), 'limit') ? 'LIMIT' : 'UPSTREAM', 'O ChatGPT não respondeu: '.$msg);
                        }
                        if ($signal === false) {
                            $stopped = true;

                            return ['output' => [], 'usage' => [], 'partialText' => $partial];
                        }
                    }
                }
                if ($eof) {
                    break;
                }
            }
        } finally {
            $stream->close();
        }
        if ($sse === true) {
            throw new OfficeLlmException('UPSTREAM', 'O ChatGPT encerrou a resposta antes do fim. Tente de novo.');
        }
        $json = json_decode($buffer, true);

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
