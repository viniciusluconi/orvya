<?php

namespace App\Modules\AiAnalysis;

use Anthropic\Lib\Streaming\MessageAccumulator;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobHandle;
use App\Core\Services\FeatureAccess;
use App\Models\AiAnalysis;
use App\Modules\AiAnalysis\Credits\AiCreditsService;
use App\Modules\Reviews\Ai\AnthropicService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Execução de uma análise (job `aiAnalysis.run`, fila `orvya-ai`, no contexto do escritório): monta a entrada do item,
 * chama o modelo pela chave de API do provedor da tarefa (Anthropic ou, quando liberada, OpenAI), interpreta a resposta
 * e grava o resultado, os tokens e o custo.
 *
 * - O pedido já conferiu permissão, chave, tetos e escritório; aqui o teto do dia é conferido de novo (pedidos
 *   enfileirados juntos) e a análise que não puder seguir termina FAILED com o motivo.
 * - Falha da API: nova tentativa pelo próprio job; na última, FAILED com a mensagem legível (sem a chave).
 * - Minuta: resposta longa por streaming. Jurisprudência: busca na web só nos domínios oficiais, com a continuação
 *   quando a API pausa a resposta (`pause_turn`) e o custo das buscas somado ao dos tokens.
 * - Análise já concluída ou de item apagado: nada a fazer.
 * - OpenAI ({@see AiAnalysisOpenAi}): o mesmo contrato da chamada. Quando ela não pode atender na hora de rodar
 *   (liberação ou integração mudou depois do pedido) ou falhou na tentativa anterior, a análise segue pelo Claude Opus
 *   5.5 com o esforço padrão da tarefa, e o modelo gravado passa a ser o que atendeu.
 * - Créditos: a leitura e a revisão de documento cobram o adicional por página depois de montar a entrada e antes de
 *   chamar o modelo; a análise que termina FAILED devolve os créditos que debitou.
 */
class AiAnalysisRunner
{
    public const JOB = 'aiAnalysis.run';

    /** Prazo de cada chamada ao modelo (s), abaixo do prazo do job. */
    public const CALL_TIMEOUT = 240;

    /** Prazo do job (s), abaixo do `timeout` do supervisor `ai` do Horizon. */
    public const JOB_TIMEOUT = 300;

    /** Minuta e revisão de peça: respostas longas, com mais raciocínio. */
    public const LONG_CALL_TIMEOUT = 780;

    public const LONG_JOB_TIMEOUT = 840;

    public const LONG_KINDS = ['DRAFT', 'DOCUMENT_REVIEW'];

    /** Custo de cada busca na web (US$ 10 por mil buscas na Anthropic), somado ao dos tokens. */
    public const WEB_SEARCH_USD = 0.01;

    /** Continuações de uma resposta pausada pela API durante as buscas. */
    private const MAX_CONTINUATIONS = 3;

    public function __construct(
        protected AnthropicService $ai,
        protected AiAnalysisSettings $settings,
        protected AiAnalysisContext $context,
        protected AiAnalysisResults $results,
        protected AiCreditsService $credits,
        protected AiAnalysisOpenAi $openai,
    ) {}

    public static function jobTimeout(string $kind): int
    {
        return in_array($kind, self::LONG_KINDS, true) ? self::LONG_JOB_TIMEOUT : self::JOB_TIMEOUT;
    }

    /** @return string situação final: DONE, FAILED ou SKIPPED */
    public function run(string $analysisId, ?JobHandle $job = null): string
    {
        $a = AiAnalysis::query()->where('id', $analysisId)->first();
        if (! $a || in_array($a->status, ['DONE', 'FAILED'], true)) {
            return 'SKIPPED';
        }
        $final = $job === null || $job->attemptsMade + 1 >= $job->maxAttempts;
        if (! FeatureAccess::enabled(AiAnalysisService::FEATURE, $a->tenantId)) {
            return $this->fail($a, 'A análise com IA não está incluída no plano do escritório.');
        }
        if ($a->kind === 'PUBLICATION' && ! FeatureAccess::enabled('publications', $a->tenantId)) {
            return $this->fail($a, 'As publicações não estão incluídas no plano do escritório.');
        }
        if (! $this->settings->ready()) {
            return $this->fail($a, 'A análise com IA está indisponível. Tente de novo mais tarde.');
        }
        if ($this->settings->overBudget() || $this->settings->officeOverBudget($a->tenantId)) {
            return $this->fail($a, 'O limite diário de uso da análise com IA foi atingido. Tente de novo amanhã.');
        }
        if (AiAnalysisSettings::providerOf($a->model) === 'openai' && (($job !== null && $job->attemptsMade > 0) || ! $this->settings->openAiFor($a->tenantId))) {
            $a->update(AiAnalysisSettings::fallback($a->kind));
        }
        $a->update(['status' => 'RUNNING', 'startedAt' => $a->startedAt ?? Carbon::now(), 'errorMessage' => null]);

        try {
            $input = $this->context->build($a);
        } catch (AiAnalysisException $e) {
            return $this->fail($a, $e->getMessage());
        }
        try {
            $this->credits->settle($a, (array) ($input['meta'] ?? []));
        } catch (AppError $e) {
            if ($e->errorCode !== 'AI_CREDITS') {
                throw $e;
            }

            return $this->fail($a, $e->getMessage());
        }

        $started = microtime(true);
        $params = $this->params($a, $input);
        try {
            $res = $this->callModel($params);
            // A busca na web pode pausar a resposta longa: a continuação reenvia o que veio e segue de onde parou.
            for ($i = 0; $res['stop'] === 'pause_turn' && $i < self::MAX_CONTINUATIONS; $i++) {
                $params['messages'] = [...$params['messages'], ['role' => 'assistant', 'content' => $res['content']]];
                $next = $this->callModel($params);
                $res = ['blocks' => [...$res['blocks'], ...$next['blocks']], 'text' => trim($res['text'].$next['text']), 'stop' => $next['stop'], 'content' => $next['content'], 'usage' => self::sumUsage($res['usage'], $next['usage'])];
            }
        } catch (Throwable $e) {
            $openai = AiAnalysisSettings::providerOf($a->model) === 'openai';
            $message = $openai ? $this->openai->explain($e) : AnthropicService::explainApiError($e);
            Log::warning('Análise com IA: falha na chamada ao modelo', ['analysisId' => $a->id, 'kind' => $a->kind, 'model' => $a->model, 'error' => $message, 'final' => $final]);
            if (! $final) {
                throw $e;
            }

            return $this->fail($a, $message, ['durationMs' => (int) ((microtime(true) - $started) * 1000)]);
        }
        $usage = $res['usage'];
        $spent = [
            'inputTokens' => (int) ($usage['input'] ?? 0),
            'outputTokens' => (int) ($usage['output'] ?? 0),
            'cacheReadTokens' => (int) ($usage['cacheRead'] ?? 0),
            'cacheWriteTokens' => (int) ($usage['cacheWrite'] ?? 0),
            'costUsd' => number_format(AiAnalysisUsage::cost($a->model, $usage) + ((int) ($usage['webSearch'] ?? 0)) * self::WEB_SEARCH_USD, 6, '.', ''),
            'durationMs' => (int) ((microtime(true) - $started) * 1000),
        ];
        if ($res['stop'] === 'refusal') {
            return $this->fail($a, 'O modelo recusou analisar este item. Faça a análise manualmente.', $spent);
        }
        if ($res['stop'] === 'max_tokens') {
            return $this->fail($a, 'A resposta do modelo ficou grande demais e foi cortada. Tente de novo.', $spent);
        }
        if ($res['stop'] === 'pause_turn') {
            return $this->fail($a, 'A pesquisa não terminou a tempo. Tente de novo com uma pergunta mais específica.', $spent);
        }
        try {
            $result = $this->results->parse($a, $res, $input['meta']);
        } catch (AiAnalysisException $e) {
            return $this->fail($a, $e->getMessage(), $spent);
        }
        $a->update($spent + ['status' => 'DONE', 'result' => $result, 'errorMessage' => null, 'finishedAt' => Carbon::now()]
            + ($a->kind === 'MOVEMENT_CLIENT' && $a->clientText === null ? ['clientText' => (string) ($result['texto'] ?? '')] : []));

        return 'DONE';
    }

    /**
     * @param  array<string, int>  $a
     * @param  array<string, int>  $b
     * @return array<string, int>
     */
    private static function sumUsage(array $a, array $b): array
    {
        $out = $a;
        foreach ($b as $k => $v) {
            $out[$k] = (int) ($out[$k] ?? 0) + (int) $v;
        }

        return $out;
    }

    /** @param  array<string, mixed>  $extra */
    protected function fail(AiAnalysis $a, string $message, array $extra = []): string
    {
        $this->credits->refund($a);
        $a->update($extra + ['status' => 'FAILED', 'errorMessage' => mb_substr($message, 0, 500), 'finishedAt' => Carbon::now()]);

        return 'FAILED';
    }

    /**
     * Parâmetros da chamada (modelo da OpenAI: {@see AiAnalysisOpenAi::params()}): as instruções fixas da tarefa em
     * cache, os dados do item na mensagem, o esforço, o formato (nas tarefas em JSON), a busca na web restrita
     * (jurisprudência) e, quando o modelo aceita, o modelo reserva do servidor.
     *
     * @param  array{content: list<array<string, mixed>>, meta: array<string, mixed>}  $input
     * @return array<string, mixed>
     */
    public function params(AiAnalysis $a, array $input): array
    {
        if (AiAnalysisSettings::providerOf($a->model) === 'openai') {
            return AiAnalysisOpenAi::params($a, $input);
        }
        $schema = AiPrompts::schema($a->kind);
        $tools = $a->kind === 'CASE_LAW' ? [[
            // A versão com filtragem dinâmica não existe no Haiku.
            'type' => str_starts_with($a->model, 'claude-haiku') ? 'web_search_20250305' : 'web_search_20260209',
            'name' => 'web_search',
            'maxUses' => AiPrompts::CASE_LAW_MAX_SEARCHES,
            'allowedDomains' => AiPrompts::CASE_LAW_DOMAINS,
        ]] : [];

        return [
            'maxTokens' => AiPrompts::MAX_TOKENS[$a->kind],
            'model' => $a->model,
            'system' => [['type' => 'text', 'text' => AiPrompts::system($a->kind), 'cacheControl' => ['type' => 'ephemeral']]],
            'messages' => [['role' => 'user', 'content' => $input['content']]],
            'outputConfig' => ['effort' => $a->effort] + ($schema ? ['format' => ['type' => 'json_schema', 'schema' => $schema]] : []),
        ] + ($tools ? ['tools' => $tools] : [])
            + ($this->ai->supportsFallback($a->model) ? ['fallbacks' => 'default', 'betas' => [AnthropicService::FALLBACK_BETA]] : []);
    }

    /**
     * Chamada ao modelo pela chave de API (nunca pelo Claude Code nem pelo Codex CLI; a OpenAI pelo serviço próprio);
     * acima de 16 mil tokens de resposta, por streaming, para não estourar o tempo limite HTTP. Devolve os blocos de texto com as citações, o conteúdo bruto (para a
     * continuação), o motivo da parada e o uso. Os testes trocam por respostas roteirizadas.
     *
     * @param  array<string, mixed>  $params
     * @return array{blocks: list<array{text: string, citations: list<array<string, mixed>>}>, text: string, stop: ?string, content: mixed, usage: array<string, int>}
     */
    protected function callModel(array $params): array
    {
        if (AiAnalysisSettings::providerOf((string) ($params['model'] ?? '')) === 'openai') {
            return $this->openai->call($params, (int) ($params['max_output_tokens'] ?? 0) > AiAnalysisOpenAi::STREAM_ABOVE_TOKENS ? self::LONG_CALL_TIMEOUT : self::CALL_TIMEOUT);
        }
        $long = (int) ($params['maxTokens'] ?? 0) > 16000;
        $client = $this->ai->client(timeout: $long ? self::LONG_CALL_TIMEOUT : self::CALL_TIMEOUT);
        if ($long) {
            $acc = MessageAccumulator::forBetaMessages();
            foreach ($client->beta->messages->createStream(...$params) as $event) {
                $acc->accumulate($event);
            }
            $message = $acc->message();
        } else {
            $message = $client->beta->messages->create(...$params);
        }
        $blocks = [];
        $text = '';
        foreach ($message->content as $block) {
            if (($block->type ?? null) !== 'text') {
                continue;
            }
            $citations = [];
            foreach ((array) ($block->citations ?? []) as $c) {
                $citations[] = array_filter([
                    'type' => $c->type ?? null,
                    'citedText' => $c->citedText ?? null,
                    'startPageNumber' => $c->startPageNumber ?? null,
                    'endPageNumber' => $c->endPageNumber ?? null,
                    'startCharIndex' => $c->startCharIndex ?? null,
                    'endCharIndex' => $c->endCharIndex ?? null,
                    'url' => $c->url ?? null,
                    'title' => $c->title ?? null,
                ], static fn ($v) => $v !== null);
            }
            $blocks[] = ['text' => (string) $block->text, 'citations' => $citations];
            $text .= $block->text;
        }
        $u = $message->usage;

        return [
            'blocks' => $blocks,
            'text' => trim($text),
            'stop' => AnthropicService::stopReason($message->stopReason),
            'content' => $message->content,
            'usage' => [
                'input' => (int) $u->inputTokens,
                'output' => (int) $u->outputTokens,
                'cacheRead' => (int) ($u->cacheReadInputTokens ?? 0),
                'cacheWrite' => (int) ($u->cacheCreationInputTokens ?? 0),
                'webSearch' => (int) ($u->serverToolUse->webSearchRequests ?? 0),
            ],
        ];
    }
}
