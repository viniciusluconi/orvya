<?php

namespace App\Modules\AiAnalysis;

use App\Models\AiAnalysis;
use App\Modules\Reviews\Ai\OpenAiService;
use Throwable;

/**
 * Análise com IA pelos modelos da OpenAI (Responses API, pela chave de API de Integrações › OpenAI), no mesmo contrato
 * da chamada à Anthropic em {@see AiAnalysisRunner::callModel()}: blocos de texto com citações, texto, motivo da parada,
 * conteúdo bruto e uso (tokens e buscas na web), para o custo e os créditos.
 *
 * - Nunca pela assinatura do ChatGPT (Codex CLI): ela é do operador e não atende os escritórios.
 * - Instruções fixas da tarefa em `instructions` e a mesma `prompt_cache_key` por tarefa, para o cache automático da
 *   OpenAI; nada fica guardado na OpenAI (`store` = false).
 * - Tarefas em JSON: saída estruturada no modo estrito, com o mesmo esquema da Anthropic.
 * - Documentos: o PDF vai como arquivo (`input_file`) e o texto como texto. A OpenAI não tem as citações de documento
 *   com página da Anthropic: as instruções pedem o trecho entre aspas e a página no próprio texto.
 * - Jurisprudência: a busca na web da OpenAI restrita aos mesmos domínios oficiais, com o teto de buscas por pedido; as
 *   citações de URL viram as citações da seção (a frase apoiada e a página oficial).
 * - Respostas longas (minuta e revisão de peça) por streaming, como na Anthropic.
 */
class AiAnalysisOpenAi
{
    /** Prefixo da chave de cache do prompt (uma por tarefa). */
    public const CACHE_KEY = 'orvya-ai-analysis';

    /** Acima deste teto de resposta, a chamada vai por streaming (o mesmo critério da Anthropic). */
    public const STREAM_ABOVE_TOKENS = 16000;

    public function __construct(protected OpenAiService $openai) {}

    /** Ligada e com a chave de API da OpenAI (Integrações › OpenAI, aba Chave de API). */
    public function usable(): bool
    {
        return $this->openai->apiUsable();
    }

    /**
     * Parâmetros da Responses API para a análise.
     *
     * @param  array{content: list<array<string, mixed>>, meta: array<string, mixed>}  $input
     * @return array<string, mixed>
     */
    public static function params(AiAnalysis $a, array $input): array
    {
        $kind = $a->kind;
        $schema = AiPrompts::schema($kind);
        $instructions = AiPrompts::system($kind);
        if (in_array($kind, ['DOCUMENT', 'DOCUMENT_REVIEW'], true)) {
            $instructions .= "\n\n".AiPrompts::QUOTES_WITHOUT_CITATIONS;
        }
        $params = [
            'model' => $a->model,
            'instructions' => $instructions,
            'input' => [['role' => 'user', 'content' => self::content($input['content'])]],
            'reasoning' => ['effort' => $a->effort],
            'max_output_tokens' => AiPrompts::MAX_TOKENS[$kind],
            'store' => false,
            'prompt_cache_key' => self::CACHE_KEY.'-'.strtolower($kind),
        ];
        if ($schema) {
            $params['text'] = ['format' => ['type' => 'json_schema', 'name' => 'analise_'.strtolower($kind), 'schema' => OpenAiService::strictSchema($schema), 'strict' => true]];
        }
        if ($kind === 'CASE_LAW') {
            $params['tools'] = [['type' => 'web_search', 'filters' => ['allowed_domains' => AiPrompts::CASE_LAW_DOMAINS]]];
            $params['max_tool_calls'] = AiPrompts::CASE_LAW_MAX_SEARCHES;
        }

        return $params;
    }

    /**
     * A entrada da análise (blocos no formato da Anthropic, montados por {@see AiAnalysisContext}) no formato da
     * Responses API: texto, PDF como arquivo (com o título antes) e documento em texto entre marcas.
     *
     * @param  list<array<string, mixed>>  $blocks
     * @return list<array<string, mixed>>
     */
    public static function content(array $blocks): array
    {
        $out = [];
        foreach ($blocks as $b) {
            $type = $b['type'] ?? null;
            if ($type === 'text') {
                $out[] = ['type' => 'input_text', 'text' => (string) ($b['text'] ?? '')];

                continue;
            }
            if ($type !== 'document') {
                continue;
            }
            $source = (array) ($b['source'] ?? []);
            $title = str_replace('"', "'", trim((string) ($b['title'] ?? '')) ?: 'Documento');
            if (($source['type'] ?? null) === 'base64') {
                $out[] = ['type' => 'input_text', 'text' => "Documento anexado a seguir: \"$title\"."];
                $out[] = ['type' => 'input_file', 'filename' => self::filename($title), 'file_data' => 'data:'.((string) ($source['mediaType'] ?? AiAnalysisContext::PDF)).';base64,'.((string) ($source['data'] ?? ''))];
            } else {
                $out[] = ['type' => 'input_text', 'text' => "<documento titulo=\"$title\">\n".((string) ($source['data'] ?? ''))."\n</documento>"];
            }
        }

        return $out;
    }

    /** Nome do arquivo do PDF enviado: o título sem caracteres especiais, com a extensão. */
    private static function filename(string $title): string
    {
        $base = trim((string) preg_replace('/[^\p{L}\p{N} ._-]+/u', '', preg_replace('/\.pdf$/i', '', $title) ?? ''));

        return mb_substr($base !== '' ? $base : 'documento', 0, 120).'.pdf';
    }

    /**
     * Chamada à Responses API, no contrato do executor. Acima de 16 mil tokens de resposta, por streaming.
     *
     * @param  array<string, mixed>  $params
     * @return array{blocks: list<array{text: string, citations: list<array<string, mixed>>}>, text: string, stop: ?string, content: mixed, usage: array<string, int>}
     */
    public function call(array $params, int $timeout): array
    {
        $stream = (int) ($params['max_output_tokens'] ?? 0) > self::STREAM_ABOVE_TOKENS;

        return self::result($this->openai->responses($params, $timeout, $stream ? static function (): void {} : null));
    }

    /**
     * Resposta da Responses API no contrato do executor: os textos com as citações de URL, o motivo da parada (a
     * chamada de ferramenta, que a análise não usa, vale como fim) e o uso com as buscas na web feitas.
     *
     * @param  array<string, mixed>  $response
     * @return array{blocks: list<array{text: string, citations: list<array<string, mixed>>}>, text: string, stop: ?string, content: mixed, usage: array<string, int>}
     */
    public static function result(array $response): array
    {
        $parsed = OpenAiService::parse($response);
        $blocks = [];
        $searches = 0;
        foreach ($parsed['content'] as $item) {
            $type = $item['type'] ?? null;
            if ($type === 'web_search_call') {
                $searches++;

                continue;
            }
            if ($type !== 'message') {
                continue;
            }
            foreach ((array) ($item['content'] ?? []) as $part) {
                if (is_array($part) && ($part['type'] ?? null) === 'output_text') {
                    array_push($blocks, ...self::split((string) ($part['text'] ?? ''), (array) ($part['annotations'] ?? [])));
                }
            }
        }

        return [
            'blocks' => $blocks,
            'text' => $parsed['text'],
            'stop' => $parsed['stop'] === 'tool_use' ? 'end_turn' : $parsed['stop'],
            'content' => $parsed['content'],
            'usage' => $parsed['usage'] + ['webSearch' => $searches],
        ];
    }

    /**
     * Texto com as citações de URL em blocos: a marca da citação (o link que a OpenAI põe no texto) sai, e a fonte fica
     * na última linha antes dela (a frase que a página apoia, que também vira o trecho citado). As linhas anteriores
     * seguem sem citação, para os títulos "## " abrirem as seções.
     *
     * @param  array<int, mixed>  $annotations
     * @return list<array{text: string, citations: list<array<string, mixed>>}>
     */
    public static function split(string $text, array $annotations): array
    {
        $length = mb_strlen($text);
        $groups = [];
        foreach ($annotations as $an) {
            if (! is_array($an) || ($an['type'] ?? null) !== 'url_citation' || ! isset($an['start_index'], $an['end_index'])) {
                continue;
            }
            $url = is_string($an['url'] ?? null) ? $an['url'] : '';
            if ($url === '') {
                continue;
            }
            $start = max(0, (int) $an['start_index']);
            $end = min($length, (int) $an['end_index']);
            if ($end > $start) {
                $groups[$start.':'.$end][] = ['url' => $url, 'title' => is_string($an['title'] ?? null) ? trim($an['title']) : ''];
            }
        }
        uksort($groups, static fn (string $x, string $y) => array_map('intval', explode(':', $x)) <=> array_map('intval', explode(':', $y)));
        $blocks = [];
        $pos = 0;
        foreach ($groups as $span => $sources) {
            [$start, $end] = array_map('intval', explode(':', $span));
            if ($start < $pos) {
                continue;
            }
            $chunk = mb_substr($text, $pos, $start - $pos);
            $pos = $end;
            $cut = mb_strrpos(rtrim($chunk), "\n");
            $before = $cut === false ? '' : mb_substr($chunk, 0, $cut + 1);
            $claim = $cut === false ? $chunk : mb_substr($chunk, $cut + 1);
            if ($before !== '') {
                $blocks[] = ['text' => $before, 'citations' => []];
            }
            $quote = trim((string) preg_replace('/^[\s*•-]+/u', '', trim($claim)));
            $citations = array_map(static fn (array $s) => ['type' => 'url_citation', 'citedText' => $quote !== '' ? $quote : ($s['title'] !== '' ? $s['title'] : $s['url']), 'url' => $s['url']] + ($s['title'] !== '' ? ['title' => $s['title']] : []), $sources);
            $last = count($blocks) - 1;
            if (trim($claim) === '' && $last >= 0 && $blocks[$last]['citations'] !== []) {
                // Outra fonte para a mesma frase.
                array_push($blocks[$last]['citations'], ...$citations);
                if ($claim !== '') {
                    $blocks[$last]['text'] .= $claim;
                }

                continue;
            }
            $blocks[] = ['text' => rtrim($claim, " \t"), 'citations' => trim($claim) === '' ? [] : $citations];
        }
        if ($pos < $length) {
            $blocks[] = ['text' => mb_substr($text, $pos), 'citations' => []];
        }

        return array_values(array_filter($blocks, static fn (array $b) => $b['text'] !== '' || $b['citations'] !== []));
    }

    /** Mensagem legível de uma falha da API da OpenAI, sem a chave. */
    public function explain(Throwable $e): string
    {
        return $this->openai->explainApiError($e);
    }
}
