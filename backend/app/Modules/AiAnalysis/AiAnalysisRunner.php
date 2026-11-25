<?php

namespace App\Modules\AiAnalysis;

use App\Core\Jobs\JobHandle;
use App\Models\AiAnalysis;
use App\Modules\Reviews\Ai\AnthropicService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Execução de uma análise (job `aiAnalysis.run`, fila `orvya-ai`, no contexto do escritório): monta a entrada do item,
 * chama o modelo pela chave de API da Anthropic, interpreta a resposta e grava o resultado, os tokens e o custo.
 *
 * - O pedido já conferiu permissão, chave, tetos e escritório; aqui o teto do dia é conferido de novo (pedidos
 *   enfileirados juntos) e a análise que não puder seguir termina FAILED com o motivo.
 * - Falha da API: nova tentativa pelo próprio job; na última, FAILED com a mensagem legível (sem a chave).
 * - Análise já concluída ou de item apagado: nada a fazer.
 */
class AiAnalysisRunner
{
    public const JOB = 'aiAnalysis.run';

    /** Prazo de cada chamada ao modelo (s), abaixo do prazo do job. */
    public const CALL_TIMEOUT = 240;

    /** Prazo do job (s), abaixo do `timeout` do supervisor `ai` do Horizon. */
    public const JOB_TIMEOUT = 300;

    public function __construct(
        protected AnthropicService $ai,
        protected AiAnalysisSettings $settings,
        protected AiAnalysisContext $context,
        protected AiAnalysisResults $results,
    ) {}

    /** @return string situação final: DONE, FAILED ou SKIPPED */
    public function run(string $analysisId, ?JobHandle $job = null): string
    {
        $a = AiAnalysis::query()->where('id', $analysisId)->first();
        if (! $a || in_array($a->status, ['DONE', 'FAILED'], true)) {
            return 'SKIPPED';
        }
        $final = $job === null || $job->attemptsMade + 1 >= $job->maxAttempts;
        if (! $this->settings->ready()) {
            return $this->fail($a, 'A análise com IA foi desligada no Orvya antes de terminar. Tente de novo mais tarde.');
        }
        if ($this->settings->overBudget() || $this->settings->officeOverBudget($a->tenantId)) {
            return $this->fail($a, 'O limite diário de uso da análise com IA foi atingido. Tente de novo amanhã.');
        }
        $a->update(['status' => 'RUNNING', 'startedAt' => $a->startedAt ?? Carbon::now(), 'errorMessage' => null]);

        try {
            $input = $this->context->build($a);
        } catch (AiAnalysisException $e) {
            return $this->fail($a, $e->getMessage());
        }

        $started = microtime(true);
        try {
            $res = $this->callModel($this->params($a, $input));
        } catch (Throwable $e) {
            $message = AnthropicService::explainApiError($e);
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
            'costUsd' => number_format(AiAnalysisUsage::cost($a->model, $usage), 6, '.', ''),
            'durationMs' => (int) ((microtime(true) - $started) * 1000),
        ];
        if ($res['stop'] === 'refusal') {
            return $this->fail($a, 'O modelo recusou analisar este item. Faça a análise manualmente.', $spent);
        }
        if ($res['stop'] === 'max_tokens') {
            return $this->fail($a, 'A resposta do modelo ficou grande demais e foi cortada. Tente de novo.', $spent);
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

    /** @param  array<string, mixed>  $extra */
    protected function fail(AiAnalysis $a, string $message, array $extra = []): string
    {
        $a->update($extra + ['status' => 'FAILED', 'errorMessage' => mb_substr($message, 0, 500), 'finishedAt' => Carbon::now()]);

        return 'FAILED';
    }

    /**
     * Parâmetros da chamada: as instruções fixas da tarefa em cache, os dados do item na mensagem, o esforço, o formato
     * (nas tarefas em JSON) e, quando o modelo aceita, o modelo reserva do servidor.
     *
     * @param  array{content: list<array<string, mixed>>, meta: array<string, mixed>}  $input
     * @return array<string, mixed>
     */
    public function params(AiAnalysis $a, array $input): array
    {
        $schema = AiPrompts::schema($a->kind);

        return [
            'maxTokens' => AiPrompts::MAX_TOKENS[$a->kind],
            'model' => $a->model,
            'system' => [['type' => 'text', 'text' => AiPrompts::system($a->kind), 'cacheControl' => ['type' => 'ephemeral']]],
            'messages' => [['role' => 'user', 'content' => $input['content']]],
            'outputConfig' => ['effort' => $a->effort] + ($schema ? ['format' => ['type' => 'json_schema', 'schema' => $schema]] : []),
        ] + ($this->ai->supportsFallback($a->model) ? ['fallbacks' => 'default', 'betas' => [AnthropicService::FALLBACK_BETA]] : []);
    }

    /**
     * Chamada ao modelo pela chave de API (nunca pelo Claude Code). Devolve os blocos de texto com as citações, o motivo
     * da parada e o uso. Os testes trocam por respostas roteirizadas.
     *
     * @param  array<string, mixed>  $params
     * @return array{blocks: list<array{text: string, citations: list<array<string, mixed>>}>, text: string, stop: ?string, usage: array<string, int>}
     */
    protected function callModel(array $params): array
    {
        $message = $this->ai->client(timeout: self::CALL_TIMEOUT)->beta->messages->create(...$params);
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
            'usage' => ['input' => (int) $u->inputTokens, 'output' => (int) $u->outputTokens, 'cacheRead' => (int) ($u->cacheReadInputTokens ?? 0), 'cacheWrite' => (int) ($u->cacheCreationInputTokens ?? 0)],
        ];
    }
}
