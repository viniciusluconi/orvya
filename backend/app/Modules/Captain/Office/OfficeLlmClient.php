<?php

namespace App\Modules\Captain\Office;

use Anthropic\Client;
use Anthropic\Core\Exceptions\APIConnectionException;
use Anthropic\Core\Exceptions\APIStatusException;
use Anthropic\Core\Exceptions\AuthenticationException;
use Anthropic\Core\Exceptions\PermissionDeniedException;
use Anthropic\Core\Exceptions\RateLimitException;
use Anthropic\Lib\Streaming\MessageAccumulator;
use Anthropic\Messages\CacheControlEphemeral;
use Anthropic\Messages\InputJSONDelta;
use Anthropic\Messages\RawContentBlockDeltaEvent;
use Anthropic\Messages\RawContentBlockStartEvent;
use Anthropic\Messages\ServerToolUseBlock;
use Anthropic\Messages\TextBlockParam;
use Anthropic\Messages\TextDelta;
use Anthropic\Messages\ToolUseBlock;
use Anthropic\Messages\WebFetchToolResultBlock;
use Anthropic\Messages\WebSearchToolResultBlock;
use App\Modules\Captain\Tools\ToolApprovalRequired;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Psr\Http\Message\ResponseInterface;
use Throwable;

/**
 * {@see OfficeLlm} de verdade: a Messages API pelo SDK da Anthropic, com a chave de API da plataforma. Uma nova
 * tentativa em falha transitória (5xx, sobrecarga, rede), desde que nenhum trecho da volta tenha chegado à pessoa
 * (senão o texto sairia repetido).
 *
 * Com `$onEvent` (o chat do Copilot), a resposta vai por streaming (`createStream` e o `MessageAccumulator` do SDK).
 *
 * Cache do prompt: o `cacheControl` de topo põe o ponto de cache no último bloco do pedido. Cada volta do ciclo de
 * ferramentas reenvia instruções, ferramentas e histórico; com o cache, a volta seguinte lê esse começo por 1/20 do
 * preço da entrada (e a primeira volta da próxima pergunta também, se vier em até 5 minutos). A Anthropic não conta
 * esses tokens em `input_tokens`: eles voltam à parte, em `cacheReadTokens` e `cacheWriteTokens`.
 *
 * Ferramentas da própria Anthropic (a pesquisa na web do chat) vêm com `server`, a definição pronta, e rodam do lado
 * dela: a resposta traz `server_tool_use` e o resultado, sem passar por `$execute`. Se o ciclo do servidor parar no
 * meio (`pause_turn`), a resposta volta inteira para o histórico e o pedido segue, com o mesmo `container` da filtragem
 * dos resultados. As páginas citadas na resposta viram a lista "Fontes" no fim do texto.
 *
 * Prompt em partes: o texto do sistema pode vir dividido por {@see CACHE_BREAK}. Cada parte antes da última vira um
 * bloco com cache de 1 hora (a parte fixa com o núcleo da base jurídica, igual para todos os escritórios); a última
 * fica com o cache normal do pedido. A gravação de 1 hora custa o dobro da entrada e volta à parte, em
 * `cacheWrite1hTokens`, para o custo sair certo.
 *
 * Uma ferramenta pode devolver um arquivo para o modelo ler (`__anexo`, o PDF de um documento): ele vai como bloco de
 * documento dentro do `tool_result`, junto com os outros dados em texto.
 */
class OfficeLlmClient implements OfficeLlm
{
    /** Separa as partes do prompt do sistema; as anteriores à última ganham cache de 1 hora. */
    public const CACHE_BREAK = "\n\n<!-- captain:cache -->\n\n";

    /** Voltas ao modelo por resposta: analisar um processo e redigir a peça passa por andamentos, documentos, base e modelo. */
    private const MAX_TURNS = 16;

    /** Páginas citadas listadas no fim da resposta. */
    private const MAX_SOURCES = 8;

    /** @param array<string, mixed> $requestOptions opções do SDK (os testes passam um `transporter` falso) */
    public function __construct(private array $requestOptions = []) {}

    public function validateKey(string $key): bool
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

    public function models(string $key): array
    {
        try {
            $r = Http::timeout(15)->withHeaders(['x-api-key' => $key, 'anthropic-version' => '2023-06-01'])->get('https://api.anthropic.com/v1/models', ['limit' => 1000]);
        } catch (ConnectionException) {
            throw new OfficeLlmException('UPSTREAM', 'Não foi possível falar com a Anthropic para buscar os modelos. Tente de novo.');
        }
        if ($r->status() === 401 || $r->status() === 403) {
            throw new OfficeLlmException('AUTH', 'A Anthropic recusou a chave de API.');
        }
        if (! $r->successful()) {
            throw new OfficeLlmException('UPSTREAM', 'A Anthropic não devolveu os modelos agora (HTTP '.$r->status().'). Tente de novo.');
        }
        $models = [];
        foreach ((array) $r->json('data') as $m) {
            if (is_array($m) && is_string($m['id'] ?? null)) {
                $models[] = ['id' => $m['id'], 'name' => (string) ($m['display_name'] ?? $m['id'])];
            }
        }

        return $models;
    }

    /**
     * Conteúdo de uma mensagem na Messages API: o texto puro, ou os anexos (imagem, PDF) antes do texto.
     *
     * @param  array{role: string, content: string, attachments?: list<array{name: string, mime: string, data: string}>}  $m
     * @return string|list<array<string, mixed>>
     */
    private static function content(array $m): string|array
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
     * Conteúdo do `tool_result`: o texto, ou os dados em texto e o arquivo (`__anexo`) como bloco de documento ou de imagem.
     *
     * @return string|list<array<string, mixed>>
     */
    private static function resultContent(mixed $result): string|array
    {
        $file = is_array($result) && is_array($result['__anexo'] ?? null) ? $result['__anexo'] : null;
        if ($file === null) {
            return self::encodeResult($result);
        }
        unset($result['__anexo']);

        if (str_starts_with((string) $file['mime'], 'image/')) {
            return [
                ['type' => 'text', 'text' => self::encodeResult($result)],
                ['type' => 'image', 'source' => ['type' => 'base64', 'media_type' => (string) $file['mime'], 'data' => (string) $file['data']]],
            ];
        }

        return [
            ['type' => 'text', 'text' => self::encodeResult($result)],
            ['type' => 'document', 'source' => ['type' => 'base64', 'media_type' => (string) $file['mime'], 'data' => (string) $file['data']], 'title' => mb_substr((string) $file['name'], 0, 200)],
        ];
    }

    /**
     * Páginas citadas nos blocos de texto (pesquisa e leitura na web), sem repetir o endereço.
     *
     * @param  list<mixed>  $content
     * @param  array<string, string>  $sources  endereço => título
     */
    private static function collectSources(array $content, array &$sources): void
    {
        foreach ($content as $b) {
            if (! is_array($b) || ($b['type'] ?? null) !== 'text' || ! is_array($b['citations'] ?? null)) {
                continue;
            }
            foreach ($b['citations'] as $c) {
                $url = is_array($c) ? (string) ($c['url'] ?? '') : '';
                if ($url !== '' && preg_match('#^https://#i', $url) && ! isset($sources[$url]) && count($sources) < self::MAX_SOURCES) {
                    $title = trim((string) ($c['title'] ?? ''));
                    $sources[$url] = $title !== '' ? $title : (string) parse_url($url, PHP_URL_HOST);
                }
            }
        }
    }

    /** O que uma pesquisa (título e endereço das páginas) ou uma leitura na web (o texto) trouxe; vazio se falhou. */
    private static function webResult(mixed $content): string
    {
        if (! is_array($content)) {
            return '';
        }
        if (is_array($content['content'] ?? null)) {
            $source = $content['content']['source'] ?? null;
            $text = is_array($source) && ($source['type'] ?? null) === 'text' ? (string) ($source['data'] ?? '') : 'Arquivo lido; leia de novo se precisar do conteúdo.';

            return trim(($content['content']['title'] ?? '').' '.($content['url'] ?? '')."\n".$text);
        }
        $lines = [];
        foreach ($content as $page) {
            if (is_array($page) && is_string($page['url'] ?? null)) {
                $lines[] = trim(($page['title'] ?? '').' '.$page['url']);
            }
        }

        return implode("\n", $lines);
    }

    /** @param array<string, string> $sources */
    private static function sourcesText(array $sources): string
    {
        if ($sources === []) {
            return '';
        }
        $links = [];
        foreach ($sources as $url => $title) {
            $label = str_replace(['[', ']', "\n"], ['(', ')', ' '], mb_substr($title, 0, 120));
            $links[] = '- ['.$label.']('.str_replace([' ', ')'], ['%20', '%29'], $url).')';
        }

        return "**Fontes:**\n".implode("\n", $links);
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

    /** Erro da Messages API (no pedido ou no meio do stream) como falha do Assistente. */
    private static function error(Throwable $e): OfficeLlmException
    {
        return match (true) {
            $e instanceof OfficeLlmException => $e,
            $e instanceof AuthenticationException, $e instanceof PermissionDeniedException => new OfficeLlmException('AUTH', 'A chave de API do Claude foi recusada.'),
            $e instanceof RateLimitException => new OfficeLlmException(self::hasRateLimitHeaders($e) ? 'LIMIT' : 'UPSTREAM', 'A conta da Anthropic atingiu o limite de uso. Tente mais tarde.'),
            // No meio do stream, o erro chega num evento de uma resposta 200 (sobrecarga, falha interna): vale nova tentativa.
            $e instanceof APIStatusException => new OfficeLlmException((($e->status ?? 500) >= 500 || ($e->status ?? 500) < 400) ? 'UPSTREAM' : 'REQUEST', 'A Anthropic recusou o pedido (HTTP '.($e->status ?? '?').').'),
            $e instanceof APIConnectionException => new OfficeLlmException('UPSTREAM', 'Não foi possível falar com a Anthropic. Tente de novo.'),
            default => new OfficeLlmException('UPSTREAM', 'A resposta da Anthropic veio incompleta. Tente de novo.'),
        };
    }

    /**
     * O prompt do sistema para a Messages API: o texto puro, ou os blocos de {@see CACHE_BREAK}, com cache de 1 hora em
     * todos menos o último. Partes vazias saem.
     *
     * @return string|list<TextBlockParam>
     */
    public static function systemBlocks(string $system): string|array
    {
        if (! str_contains($system, self::CACHE_BREAK)) {
            return $system;
        }
        $parts = array_values(array_filter(explode(self::CACHE_BREAK, $system), static fn (string $p) => trim($p) !== ''));
        $last = count($parts) - 1;
        $blocks = [];
        foreach ($parts as $i => $text) {
            $blocks[] = $i < $last ? TextBlockParam::with(text: $text, cacheControl: CacheControlEphemeral::with(ttl: '1h')) : TextBlockParam::with(text: $text);
        }

        return $blocks;
    }

    public function run(string $apiKey, string $model, string $system, array $messages, array $tools = [], ?callable $execute = null, int $maxTokens = 4000, ?callable $onEvent = null, ?string $effort = null): array
    {
        $usage = [];
        $transcript = [];
        try {
            return $this->converse($apiKey, $model, $system, $messages, $tools, $execute, $maxTokens, $onEvent, $effort, $usage, $transcript);
        } catch (OfficeLlmException $e) {
            [$e->usage, $e->transcript] = [$usage, $transcript];
            throw $e;
        }
    }

    /**
     * O ciclo de {@see run()}. `$usage` e `$transcript` guardam o gasto e a conversa das voltas já completas, para a falha
     * no meio.
     *
     * @param  array<string, int>  $usage
     * @param  list<array<string, mixed>>  $transcript
     */
    private function converse(string $apiKey, string $model, string $system, array $messages, array $tools, ?callable $execute, int $maxTokens, ?callable $onEvent, ?string $effort, array &$usage, array &$transcript): array
    {
        $client = new Client(apiKey: $apiKey, requestOptions: $this->requestOptions !== [] ? $this->requestOptions : null);
        $systemParam = self::systemBlocks($system);
        $cacheWrite1h = 0;
        $params = array_map(static fn (array $t) => $t['server'] ?? ['name' => $t['name'], 'description' => $t['description'], 'input_schema' => $t['schema']], $tools);
        $msgs = array_map(static fn (array $m) => ['role' => $m['role'], 'content' => self::content($m)], $messages);
        $used = [];
        $in = 0;
        $out = 0;
        $cacheRead = 0;
        $cacheWrite = 0;
        $shown = '';
        $container = null;
        /** @var array<string, string> $sources */
        $sources = [];
        $finish = function (string $text) use (&$sources, &$shown, $onEvent): string {
            $list = self::sourcesText($sources);
            if ($list === '') {
                return $text;
            }
            if ($onEvent !== null) {
                $onEvent('text', ['text' => ($shown !== '' ? "\n\n" : '').$list]);
                $shown .= ($shown !== '' ? "\n\n" : '').$list;

                return trim($shown);
            }

            return trim($text !== '' ? $text."\n\n".$list : $list);
        };
        for ($turn = 0; $turn < self::MAX_TURNS; $turn++) {
            $args = ['maxTokens' => $maxTokens, 'messages' => $msgs, 'model' => $model, 'system' => $systemParam, 'thinking' => ['type' => 'adaptive'], 'cacheControl' => ['type' => 'ephemeral']];
            if ($effort !== null) {
                $args['outputConfig'] = ['effort' => $effort];
            }
            if ($params !== []) {
                $args['tools'] = $params;
            }
            if ($container !== null) {
                $args['container'] = $container;
            }
            $stopped = false;
            if ($onEvent === null) {
                $res = self::decode(self::retrying(static function () use ($client, $args) {
                    try {
                        return $client->messages->create(...$args);
                    } catch (Throwable $e) {
                        throw self::error($e);
                    }
                }));
            } else {
                $emitted = false;
                $res = self::retrying(function () use ($client, $args, $onEvent, &$emitted, &$stopped, $shown) {
                    return $this->stream($client, $args, $onEvent, $emitted, $stopped, $shown);
                }, static function () use (&$emitted) {
                    return ! $emitted;
                });
            }
            $in += (int) ($res['usage']['input_tokens'] ?? 0);
            $out += (int) ($res['usage']['output_tokens'] ?? 0);
            $cacheRead += (int) ($res['usage']['cache_read_input_tokens'] ?? 0);
            $cacheWrite += (int) ($res['usage']['cache_creation_input_tokens'] ?? 0);
            $cacheWrite1h += (int) ($res['usage']['cache_creation']['ephemeral_1h_input_tokens'] ?? 0);
            $usage = ['inputTokens' => $in, 'outputTokens' => $out, 'cacheReadTokens' => $cacheRead, 'cacheWriteTokens' => $cacheWrite, 'cacheWrite1hTokens' => $cacheWrite1h];
            $content = is_array($res['content'] ?? null) ? $res['content'] : [];
            if (is_string($res['container']['id'] ?? null)) {
                $container = $res['container']['id'];
            }
            self::collectSources($content, $sources);
            $text = implode('', array_map(static fn ($b) => is_array($b) && ($b['type'] ?? null) === 'text' ? (string) ($b['text'] ?? '') : '', $content));
            if ($onEvent !== null && trim($text) !== '') {
                $shown .= ($shown !== '' ? "\n\n" : '').trim($text);
            }
            if ($stopped) {
                return ['text' => trim($shown), 'tools' => $used, 'inputTokens' => $in, 'outputTokens' => $out, 'cacheReadTokens' => $cacheRead, 'cacheWriteTokens' => $cacheWrite, 'cacheWrite1hTokens' => $cacheWrite1h, 'stopped' => true];
            }
            // O ciclo das ferramentas da Anthropic parou no meio: a resposta volta como está e o pedido segue de onde parou.
            if (($res['stop_reason'] ?? null) === 'pause_turn' && $content !== []) {
                $msgs[] = ['role' => 'assistant', 'content' => $content];

                continue;
            }
            $calls = array_values(array_filter($content, static fn ($b) => is_array($b) && ($b['type'] ?? null) === 'tool_use'));
            if (($res['stop_reason'] ?? null) !== 'tool_use' || $calls === [] || $execute === null) {
                if (($res['stop_reason'] ?? null) === 'refusal' && trim($text) === '') {
                    $text = 'O Assistente não pode ajudar com este pedido.';
                    if ($onEvent !== null) {
                        $onEvent('text', ['text' => ($shown !== '' ? "\n\n" : '').$text]);
                        $shown .= ($shown !== '' ? "\n\n" : '').$text;
                    }
                }

                return ['text' => $finish($onEvent !== null ? trim($shown) : trim($text)), 'tools' => $used, 'inputTokens' => $in, 'outputTokens' => $out, 'cacheReadTokens' => $cacheRead, 'cacheWriteTokens' => $cacheWrite, 'cacheWrite1hTokens' => $cacheWrite1h];
            }
            $msgs[] = ['role' => 'assistant', 'content' => $content];
            $results = [];
            $pending = [];
            foreach ($calls as $c) {
                $used[] = (string) $c['name'];
                $input = is_array($c['input'] ?? null) ? $c['input'] : [];
                try {
                    $results[] = ['type' => 'tool_result', 'tool_use_id' => $c['id'], 'content' => self::resultContent($execute((string) $c['name'], $input))];
                } catch (ToolApprovalRequired $needsApproval) {
                    $pending[] = ['id' => (string) $c['id'], 'name' => (string) $c['name'], 'input' => $input, 'summary' => $needsApproval->summary, 'detail' => $needsApproval->detail];
                } catch (Throwable $t) {
                    $results[] = ['type' => 'tool_result', 'tool_use_id' => $c['id'], 'content' => 'Erro: '.$t->getMessage(), 'is_error' => true];
                }
            }
            // Alguma ferramenta desta volta altera dados: a execução para e volta ao chamador com o que já tem. A
            // Messages API exige um resultado para cada pedido da volta, então a volta inteira só segue depois de a
            // pessoa decidir — e é por isso que os resultados já calculados vão junto, em vez de serem refeitos.
            if ($pending !== []) {
                return [
                    'text' => trim($onEvent !== null ? $shown : $text), 'tools' => $used, 'inputTokens' => $in, 'outputTokens' => $out, 'cacheReadTokens' => $cacheRead, 'cacheWriteTokens' => $cacheWrite, 'cacheWrite1hTokens' => $cacheWrite1h,
                    'paused' => true, 'transcript' => $msgs, 'results' => $results, 'pending' => $pending,
                ];
            }
            $msgs[] = ['role' => 'user', 'content' => $results];
            $transcript = $msgs;
        }

        $message = 'O Assistente usou ferramentas demais nesta pergunta. Reformule de forma mais específica.';
        throw new OfficeLlmException('UPSTREAM', $message, $message);
    }

    /**
     * Uma volta da Messages API por streaming: cada trecho de texto vai para `$onEvent` (com a quebra de parágrafo
     * entre as voltas) e o início de um pedido de ferramenta também. Devolve a mensagem acumulada, como o `create`.
     *
     * @param  array<string, mixed>  $args
     * @return array<string, mixed>
     */
    private function stream(Client $client, array $args, callable $onEvent, bool &$emitted, bool &$stopped, string $shown): array
    {
        $acc = MessageAccumulator::forMessages();
        $started = false;
        $inputs = new ToolInputStream;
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
                } elseif ($event instanceof RawContentBlockDeltaEvent && $event->delta instanceof InputJSONDelta) {
                    $draft = $inputs->delta($event->index, $event->delta->partialJSON);
                    $signal = $draft !== null ? $onEvent('tool_input', $draft) : null;
                } elseif ($event instanceof RawContentBlockStartEvent && ($event->contentBlock instanceof WebSearchToolResultBlock || $event->contentBlock instanceof WebFetchToolResultBlock)) {
                    $block = self::decode($event->contentBlock);
                    $found = self::webResult($block['content'] ?? null);
                    if ($found !== '') {
                        $signal = $onEvent('found', ['name' => $event->contentBlock instanceof WebSearchToolResultBlock ? 'web_search' : 'web_fetch', 'input' => $inputs->input((string) ($block['tool_use_id'] ?? '')), 'result' => $found]);
                    }
                } elseif ($event instanceof RawContentBlockStartEvent && $event->contentBlock instanceof ToolUseBlock) {
                    $inputs->start($event->index, $event->contentBlock->id, $event->contentBlock->name, false);
                    $signal = $onEvent('tool', ['name' => $event->contentBlock->name]);
                } elseif ($event instanceof RawContentBlockStartEvent && $event->contentBlock instanceof ServerToolUseBlock) {
                    // Roda na Anthropic: não haverá chamada a `$execute` para fechar a etapa.
                    $inputs->start($event->index, $event->contentBlock->id, (string) $event->contentBlock->name, true);
                    $signal = $onEvent('tool', ['name' => (string) $event->contentBlock->name, 'server' => true]);
                }
                if ($signal === false) {
                    $stopped = true;
                    $stream->close();
                    break;
                }
            }
        } catch (Throwable $e) {
            throw self::error($e);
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
            throw self::error($e);
        }
    }
}
