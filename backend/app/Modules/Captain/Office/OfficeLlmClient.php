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
use App\Modules\Captain\AnthropicClient;
use App\Modules\Captain\ClaudeCodeRunner;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Psr\Http\Message\ResponseInterface;
use Throwable;

/**
 * {@see OfficeLlm} de verdade: Messages API pelo SDK da Anthropic (Amicus e Claude) e a API Responses do ChatGPT
 * (Sign in with ChatGPT) pelo cliente HTTP. Uma nova tentativa em falha transitória (5xx, sobrecarga, rede), desde que
 * nenhum trecho da volta tenha chegado à pessoa (senão o texto sairia repetido).
 *
 * Com `$onEvent` (o chat do Amicus), a Messages API vai por streaming (`createStream` e o `MessageAccumulator` do SDK)
 * e a API Responses é lida evento a evento, à medida que chega.
 */
class OfficeLlmClient implements OfficeLlm
{
    private const MAX_TURNS = 8;

    /** @param array<string, mixed> $requestOptions opções do SDK (os testes passam um `transporter` falso) */
    public function __construct(private array $requestOptions = []) {}

    public function run(array $credential, string $model, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000, ?callable $onEvent = null, ?string $effort = null): array
    {
        return $credential['provider'] === 'CHATGPT'
            ? $this->chatgpt($credential, $model, $system, $messages, $tools, $execute, $maxTokens, $onEvent, $effort)
            : $this->anthropic((string) ($credential['apiKey'] ?? ''), $model, $system, $messages, $tools, $execute, $maxTokens, $onEvent, $effort);
    }

    /** Beta que a Messages API pede junto com um token OAuth (Authorization: Bearer) no lugar da chave de API. */
    public const OAUTH_BETA = AnthropicClient::OAUTH_BETA;

    /** Token do Claude Code (`claude setup-token`): sk-ant-oat…; a chave de API do Console é sk-ant-api…. */
    public static function isClaudeCodeToken(string $credential): bool
    {
        return AnthropicClient::isClaudeCodeToken($credential);
    }

    public function validateClaudeKey(string $key): bool
    {
        $headers = self::isClaudeCodeToken($key)
            ? ['Authorization' => 'Bearer '.$key, 'anthropic-beta' => self::OAUTH_BETA, 'anthropic-version' => '2023-06-01']
            : ['x-api-key' => $key, 'anthropic-version' => '2023-06-01'];
        try {
            $r = Http::timeout(15)->withHeaders($headers)->get('https://api.anthropic.com/v1/models', ['limit' => 1]);
        } catch (ConnectionException) {
            throw new OfficeLlmException('UPSTREAM', 'Não foi possível falar com a Anthropic para conferir a chave. Tente de novo.');
        }
        if (self::isClaudeCodeToken($key)) {
            // Token do Claude Code: só o 401 diz que ele não vale. O token do `claude setup-token` é de inferência e a
            // listagem de modelos pode responder 403 por escopo, com o token válido.
            if ($r->status() === 401) {
                Log::warning('Amicus: token do Claude Code recusado na conferência', ['status' => 401, 'erro' => mb_substr((string) $r->json('error.message'), 0, 200), 'tamanho' => strlen($key), 'fim' => substr($key, -4)]);

                return false;
            }
            if ($r->serverError()) {
                throw new OfficeLlmException('UPSTREAM', 'A Anthropic não conferiu o token agora (HTTP '.$r->status().'). Tente de novo.');
            }

            return true;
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
    /**
     * Conteúdo de uma mensagem na Messages API: o texto puro, ou os anexos (imagem, PDF) antes do texto.
     *
     * @param  array{role: string, content: string, attachments?: list<array{name: string, mime: string, data: string}>}  $m
     */
    private static function anthropicContent(array $m): string|array
    {
        $files = $m['role'] === 'user' ? ($m['attachments'] ?? []) : [];
        if ($files === []) {
            return $m['content'];
        }
        $blocks = array_map(static fn (array $f) => $f['mime'] === 'application/pdf'
            ? ['type' => 'document', 'source' => ['type' => 'base64', 'media_type' => 'application/pdf', 'data' => $f['data']], 'title' => $f['name']]
            : ['type' => 'image', 'source' => ['type' => 'base64', 'media_type' => $f['mime'], 'data' => $f['data']]], $files);

        return [...$blocks, ['type' => 'text', 'text' => $m['content']]];
    }

    /**
     * Anexos (imagem, PDF) de uma mensagem da pessoa na API Responses, antes do texto.
     *
     * @param  array{role: string, content: string, attachments?: list<array{name: string, mime: string, data: string}>}  $m
     * @return list<array<string, string>>
     */
    private static function responsesFiles(array $m): array
    {
        return array_map(static fn (array $f) => $f['mime'] === 'application/pdf'
            ? ['type' => 'input_file', 'filename' => $f['name'], 'file_data' => 'data:application/pdf;base64,'.$f['data']]
            : ['type' => 'input_image', 'image_url' => 'data:'.$f['mime'].';base64,'.$f['data']], $m['role'] === 'user' ? ($m['attachments'] ?? []) : []);
    }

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

    /** A resposta 429 traz os cabeçalhos de um limite de uso de verdade (quando tentar de novo, situação do limite)? */
    private static function hasRateLimitHeaders(RateLimitException $e): bool
    {
        $response = $e->response ?? null;
        if (! $response instanceof ResponseInterface) {
            return true;
        }
        if ($response->hasHeader('retry-after')) {
            return true;
        }
        foreach (array_keys($response->getHeaders()) as $name) {
            if (str_starts_with(strtolower((string) $name), 'anthropic-ratelimit-')) {
                return true;
            }
        }

        return false;
    }

    /** Erro da Messages API (no pedido ou no meio do stream) como falha do Amicus. */
    private static function anthropicError(Throwable $e, string $key = ''): OfficeLlmException
    {
        // Token da assinatura (Claude Code) recusado pela Anthropic fora do Claude Code: 429 com a mensagem genérica
        // "Error" e sem os cabeçalhos de limite (retry-after, anthropic-ratelimit-*) de um limite de uso de verdade.
        if ($e instanceof RateLimitException && self::isClaudeCodeToken($key) && ! self::hasRateLimitHeaders($e)) {
            Log::warning('Amicus: a Anthropic recusou o token da assinatura (429 sem cabeçalhos de limite)', ['mensagem' => mb_substr((string) $e->getAPIMessage(), 0, 200)]);

            return new OfficeLlmException('REQUEST', 'A Anthropic não aceitou o token da assinatura do Claude neste uso (resposta 429 sem limite de uso informado). Não é o limite da sua conta: use uma chave de API do Console da Anthropic ou conecte outra conta de IA.');
        }

        return match (true) {
            $e instanceof OfficeLlmException => $e,
            $e instanceof AuthenticationException, $e instanceof PermissionDeniedException => new OfficeLlmException('AUTH', 'A chave da API da Anthropic foi recusada. Revise a conta de IA em Configurações › Amicus.'),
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
    private function anthropic(string $key, string $model, string $system, array $messages, array $tools, ?callable $execute, int $maxTokens, ?callable $onEvent, ?string $effort = null): array
    {
        // Token da assinatura do Claude: a resposta vem do Claude Code oficial rodando no serviço isolado (a API recusa
        // esse token fora do Claude Code). Com um transporte próprio (os testes do cliente), vai direto à API.
        if (self::isClaudeCodeToken($key) && $this->requestOptions === [] && ClaudeCodeRunner::available()) {
            $runner = app(ClaudeCodeRunner::class);
            // Com ferramentas, o Claude Code consulta o Orvya pela ponte MCP e cada consulta roda aqui.
            if ($tools !== [] && $execute !== null) {
                return $runner->runWithTools($key, $model, $system, $messages, $tools, $execute, $effort, $onEvent);
            }
            $r = $runner->run($key, $model, $system, $messages, $effort);
            if ($onEvent !== null && $r['text'] !== '') {
                $onEvent('text', ['text' => $r['text']]);
            }

            return $r;
        }
        // Chave de API ou token do Claude Code (Authorization: Bearer com o beta de OAuth em todo pedido).
        $client = AnthropicClient::for($key, $this->requestOptions);
        $params = array_map(static fn (array $t) => ['name' => $t['name'], 'description' => $t['description'], 'input_schema' => $t['schema']], $tools);
        $msgs = array_map(static fn (array $m) => ['role' => $m['role'], 'content' => self::anthropicContent($m)], $messages);
        $used = [];
        $in = 0;
        $out = 0;
        $shown = '';
        for ($turn = 0; $turn < self::MAX_TURNS; $turn++) {
            $args = ['maxTokens' => $maxTokens, 'messages' => $msgs, 'model' => $model, 'system' => $system, 'thinking' => ['type' => 'adaptive']];
            if ($effort !== null) {
                $args['outputConfig'] = ['effort' => $effort];
            }
            if ($params !== []) {
                $args['tools'] = $params;
            }
            $stopped = false;
            if ($onEvent === null) {
                $res = self::decode(self::retrying(static function () use ($client, $args, $key) {
                    try {
                        return $client->messages->create(...$args);
                    } catch (Throwable $e) {
                        throw self::anthropicError($e, $key);
                    }
                }));
            } else {
                $emitted = false;
                $res = self::retrying(function () use ($client, $args, $onEvent, &$emitted, &$stopped, $shown, $key) {
                    return $this->anthropicStream($client, $args, $onEvent, $emitted, $stopped, $shown, $key);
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
                    $text = 'O Amicus não pode ajudar com este pedido.';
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

        throw new OfficeLlmException('UPSTREAM', 'O Amicus usou ferramentas demais nesta pergunta. Reformule de forma mais específica.');
    }

    /**
     * Uma volta da Messages API por streaming: cada trecho de texto vai para `$onEvent` (com a quebra de parágrafo
     * entre as voltas) e o início de um pedido de ferramenta também. Devolve a mensagem acumulada, como o `create`.
     *
     * @param  array<string, mixed>  $args
     * @return array<string, mixed>
     */
    private function anthropicStream(Client $client, array $args, callable $onEvent, bool &$emitted, bool &$stopped, string $shown, string $key = ''): array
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
            throw self::anthropicError($e, $key);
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
            throw self::anthropicError($e, $key);
        }
    }

    /**
     * @param  array{provider: string, accessToken?: string, accountId?: string|null}  $cred
     * @param  list<array{role: string, content: string}>  $messages
     * @param  list<array{name: string, description: string, schema: array<string, mixed>}>  $tools
     * @return array{text: string, tools: list<string>, inputTokens: int, outputTokens: int, stopped?: bool}
     */
    private function chatgpt(array $cred, string $model, string $system, array $messages, array $tools, ?callable $execute, int $maxTokens, ?callable $onEvent, ?string $effort = null): array
    {
        $input = array_map(static fn (array $m) => [
            'role' => $m['role'],
            'content' => [...self::responsesFiles($m), ['type' => $m['role'] === 'assistant' ? 'output_text' : 'input_text', 'text' => $m['content']]],
        ], $messages);
        $fns = array_map(static fn (array $t) => ['type' => 'function', 'name' => $t['name'], 'description' => $t['description'], 'parameters' => $t['schema'], 'strict' => false], $tools);
        $used = [];
        $in = 0;
        $out = 0;
        $shown = '';
        for ($turn = 0; $turn < self::MAX_TURNS; $turn++) {
            $body = ['model' => $model, 'instructions' => $system, 'input' => $input, 'store' => false, 'stream' => true, 'max_output_tokens' => $maxTokens];
            if ($effort !== null) {
                // O ChatGPT aceita até high: xhigh e max viram high.
                $body['reasoning'] = ['effort' => in_array($effort, ['low', 'medium'], true) ? $effort : 'high'];
            }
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

        throw new OfficeLlmException('UPSTREAM', 'O Amicus usou ferramentas demais nesta pergunta. Reformule de forma mais específica.');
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
            throw new OfficeLlmException('AUTH', 'A conexão com o ChatGPT expirou ou foi revogada. Reconecte em Configurações › Amicus.');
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
