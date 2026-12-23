<?php

namespace App\Modules\Captain\Tools;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Models\CaptainAssistant;
use App\Models\CaptainRun;
use App\Models\CaptainToolCall;
use App\Modules\Captain\Office\OfficeAccountService;
use App\Modules\Captain\Office\OfficeCopilot;
use Illuminate\Support\Carbon;

/**
 * Uma execução do Assistente que pode parar no meio.
 *
 * O ciclo: a pergunta vai ao modelo com todas as ferramentas; se ele pedir uma que altera dados, a execução é gravada
 * em `AWAITING_APPROVAL` com a chamada pendente e volta para a tela, que mostra o que vai acontecer; a pessoa confirma
 * ou recusa cada chamada; e a execução continua de onde parou, com o resultado real de quem foi confirmado e uma
 * recusa explícita para quem não foi.
 *
 * É esta a forma de cumprir "nenhuma alteração sem confirmação explícita na interface" para as ferramentas de fora do
 * Orvya. As ferramentas do próprio Orvya continuam só de leitura, com as propostas (`propor_atividade`) que a pessoa
 * confirma no formulário de sempre, e os arquivos de `gerar_documento`, entregues no chat.
 */
class RunService
{
    public const KINDS = ['CHAT', 'COPILOT', 'PLAYGROUND'];

    /** Teto de voltas de confirmação numa execução, para não existir vai-e-vem infinito. */
    public const MAX_RESUMES = 10;

    /** Execuções paradas há mais do que isto não são mais retomáveis. */
    public const EXPIRE_HOURS = 24;

    public function __construct(
        private OfficeAccountService $account,
        private OfficeCopilot $copilot,
        private ToolRegistry $registry,
        private AuditService $audit,
    ) {}

    /**
     * Começa uma execução. Devolve a resposta, ou a execução parada esperando confirmação.
     *
     * @param  list<array{role: string, content: string}>  $history
     * @return array<string, mixed>
     */
    public function start(string $message, string $kind = 'CHAT', ?string $assistantId = null, array $history = []): array
    {
        $assistant = $this->assistant($assistantId);
        $run = CaptainRun::query()->create([
            'tenantId' => Ctx::tenantId(),
            'userId' => Ctx::userId(),
            'assistantId' => $assistant?->id,
            'kind' => in_array($kind, self::KINDS, true) ? $kind : 'CHAT',
            'status' => 'RUNNING',
            'context' => ['message' => $message, 'history' => array_slice($history, -12)],
        ]);
        $messages = [...array_slice($history, -12), ['role' => 'user', 'content' => $message]];

        return $this->drive($run, $messages, $assistant?->id);
    }

    /**
     * Continua uma execução parada, depois de a pessoa decidir sobre cada chamada pendente.
     *
     * @param  array<string, bool>  $decisions  id da chamada => confirmada
     * @return array<string, mixed>
     */
    public function resume(string $runId, array $decisions): array
    {
        $run = $this->find($runId);
        if ($run->status !== 'AWAITING_APPROVAL') {
            throw Errors::conflict('CAPTAIN_RUN_NOT_WAITING', 'Esta execução não está esperando confirmação.');
        }
        if ($run->updatedAt !== null && $run->updatedAt->lt(Carbon::now()->subHours(self::EXPIRE_HOURS))) {
            $run->update(['status' => 'STOPPED', 'error' => 'A confirmação expirou.', 'finishedAt' => Carbon::now()]);

            throw Errors::rule('CAPTAIN_RUN_EXPIRED', 'Esta ação esperou demais pela confirmação. Peça de novo ao Assistente.');
        }
        if ((int) $run->modelCalls > self::MAX_RESUMES) {
            $run->update(['status' => 'STOPPED', 'error' => 'Confirmações demais numa execução.', 'finishedAt' => Carbon::now()]);

            throw Errors::rule('CAPTAIN_RUN_TOO_LONG', 'Esta conversa pediu confirmações demais. Comece de novo com um pedido mais específico.');
        }

        $pending = CaptainToolCall::query()->where('runId', $run->id)->where('status', 'PENDING_APPROVAL')->get();
        if ($pending->isEmpty()) {
            throw Errors::conflict('CAPTAIN_RUN_NOTHING_PENDING', 'Não há nada esperando confirmação nesta execução.');
        }
        // Só uma confirmação segue: um segundo clique (ou outra aba) não repete as ações.
        if (CaptainRun::query()->where('id', $run->id)->where('status', 'AWAITING_APPROVAL')->update(['status' => 'RUNNING']) === 0) {
            throw Errors::conflict('CAPTAIN_RUN_NOT_WAITING', 'Esta execução não está esperando confirmação.');
        }
        $run->refresh();
        $results = $this->storedResults($run);
        foreach ($pending as $call) {
            $results[] = $this->decide($run, $call, ($decisions[$call->callId] ?? false) === true);
        }
        $transcript = is_array($run->transcript) ? $run->transcript : [];
        $messages = [...$transcript, ['role' => 'user', 'content' => $results]];

        return $this->drive($run, $messages, $run->assistantId);
    }

    /** Recusa tudo o que está pendente e encerra a execução. */
    public function cancel(string $runId): array
    {
        $run = $this->find($runId);
        if (in_array($run->status, ['DONE', 'FAILED', 'STOPPED'], true)) {
            return self::view($run);
        }
        CaptainToolCall::query()->where('runId', $run->id)->where('status', 'PENDING_APPROVAL')
            ->update(['status' => 'REJECTED', 'updatedAt' => Carbon::now()]);
        $run->update(['status' => 'STOPPED', 'finishedAt' => Carbon::now()]);
        $this->audit->log(['action' => 'captain.run.cancel', 'entity' => 'CaptainRun', 'entityId' => $run->id]);

        return self::view($run->refresh());
    }

    public function find(string $id): CaptainRun
    {
        $run = CaptainRun::query()->where('id', $id)->first() ?? throw Errors::notFound('Execução não encontrada.');
        // A execução é de quem perguntou: outra pessoa do escritório não decide por ela.
        if ($run->userId !== null && $run->userId !== Ctx::userId()) {
            throw Errors::notFound('Execução não encontrada.');
        }

        return $run;
    }

    /** @return array<string, mixed> */
    public function show(string $id): array
    {
        return self::view($this->find($id));
    }

    /**
     * Uma volta do modelo: ou termina, ou para esperando confirmação.
     *
     * @param  list<array{role: string, content: string|list<array<string, mixed>>}>  $messages
     * @return array<string, mixed>
     */
    private function drive(CaptainRun $run, array $messages, ?string $assistantId): array
    {
        $proposals = [];
        $feature = $run->kind === 'PLAYGROUND' ? 'knowledge' : 'copilot';
        // A pergunta é cobrada na primeira volta; a continuação depois da confirmação não cobra de novo.
        try {
            $r = $this->account->run($feature, strtolower($run->kind), $this->copilot->system(), $messages, $this->registry->tools($assistantId), function (string $name, array $input) use ($assistantId, &$proposals) {
                return $this->registry->execute($name, $input, $assistantId, $proposals);
            }, 4000, charge: (int) $run->modelCalls > 0 ? OfficeAccountService::CHARGE_NONE : OfficeAccountService::CHARGE_QUESTION);
        } catch (\Throwable $e) {
            $run->update(['status' => 'FAILED', 'error' => mb_substr($e->getMessage(), 0, 500), 'finishedAt' => Carbon::now()]);

            throw $e;
        }
        $run->update([
            'modelCalls' => (int) $run->modelCalls + 1,
            'inputTokens' => (int) $run->inputTokens + (int) ($r['inputTokens'] ?? 0),
            'outputTokens' => (int) $run->outputTokens + (int) ($r['outputTokens'] ?? 0),
        ]);

        if (($r['paused'] ?? false) === true) {
            return $this->pause($run, $r, $proposals);
        }
        $run->update([
            'status' => 'DONE',
            'transcript' => [],
            'finishedAt' => Carbon::now(),
        ]);

        return [
            'runId' => $run->id,
            'status' => 'DONE',
            'text' => $r['text'],
            'tools' => $r['tools'],
            'proposals' => $proposals,
            'pending' => [],
        ];
    }

    /**
     * Grava a execução parada: o que já rodou nesta volta, o que espera confirmação e as mensagens para continuar.
     *
     * @param  array<string, mixed>  $r
     * @param  list<array<string, mixed>>  $proposals
     * @return array<string, mixed>
     */
    private function pause(CaptainRun $run, array $r, array $proposals): array
    {
        $run->update([
            'status' => 'AWAITING_APPROVAL',
            'transcript' => $r['transcript'] ?? [],
            'context' => [...(is_array($run->context) ? $run->context : []), 'results' => $r['results'] ?? [], 'proposals' => $proposals],
        ]);
        $pending = [];
        foreach ($r['pending'] ?? [] as $call) {
            $detail = is_array($call['detail'] ?? null) ? $call['detail'] : [];
            CaptainToolCall::query()->create([
                'tenantId' => $run->tenantId,
                'runId' => $run->id,
                'callId' => (string) $call['id'],
                'name' => (string) $call['name'],
                'kind' => (string) ($detail['kind'] ?? 'CUSTOM'),
                'status' => 'PENDING_APPROVAL',
                'arguments' => is_array($call['input'] ?? null) ? $call['input'] : [],
            ]);
            $pending[] = [
                'callId' => (string) $call['id'],
                'name' => (string) $call['name'],
                'title' => (string) ($detail['title'] ?? $call['name']),
                'kind' => (string) ($detail['kind'] ?? 'CUSTOM'),
                'summary' => (string) ($call['summary'] ?? ''),
                'arguments' => is_array($call['input'] ?? null) ? $call['input'] : [],
            ];
        }
        $this->audit->log(['action' => 'captain.run.awaiting', 'entity' => 'CaptainRun', 'entityId' => $run->id, 'after' => ['pending' => array_column($pending, 'name')]]);

        return [
            'runId' => $run->id,
            'status' => 'AWAITING_APPROVAL',
            'text' => $r['text'],
            'tools' => $r['tools'],
            'proposals' => $proposals,
            'pending' => $pending,
        ];
    }

    /**
     * Roda (ou recusa) uma chamada que estava pendente e devolve o resultado para o modelo.
     *
     * @return array<string, mixed>
     */
    private function decide(CaptainRun $run, CaptainToolCall $call, bool $approved): array
    {
        if (! $approved) {
            $call->update(['status' => 'REJECTED']);
            $this->audit->log(['action' => 'captain.run.reject', 'entity' => 'CaptainToolCall', 'entityId' => $call->id, 'after' => ['name' => $call->name]]);

            return ['type' => 'tool_result', 'tool_use_id' => $call->callId, 'content' => 'A pessoa não autorizou esta ação. Não foi feita nenhuma alteração. Siga sem ela e diga isso na resposta.'];
        }
        $call->update(['status' => 'APPROVED', 'approvedById' => Ctx::userId(), 'approvedAt' => Carbon::now()]);
        $this->audit->log(['action' => 'captain.run.approve', 'entity' => 'CaptainToolCall', 'entityId' => $call->id, 'after' => ['name' => $call->name]]);
        $arguments = is_array($call->arguments) ? $call->arguments : [];
        $result = $this->registry->runApproved($call->name, $arguments, $run->assistantId);
        $failed = isset($result['erro']);
        $call->update([
            'status' => $failed ? 'FAILED' : 'DONE',
            'result' => $result,
            'error' => $failed ? mb_substr((string) $result['erro'], 0, 500) : null,
        ]);

        return [
            'type' => 'tool_result',
            'tool_use_id' => $call->callId,
            'content' => (string) json_encode($result, JSON_UNESCAPED_UNICODE),
            ...($failed ? ['is_error' => true] : []),
        ];
    }

    /**
     * Os resultados das ferramentas que já rodaram na volta em que a execução parou.
     *
     * @return list<array<string, mixed>>
     */
    private function storedResults(CaptainRun $run): array
    {
        $context = is_array($run->context) ? $run->context : [];

        return is_array($context['results'] ?? null) ? array_values($context['results']) : [];
    }

    private function assistant(?string $assistantId): ?CaptainAssistant
    {
        if ($assistantId !== null) {
            return CaptainAssistant::query()->where('id', $assistantId)->first()
                ?? throw Errors::notFound('Assistente não encontrado.');
        }

        return CaptainAssistant::query()->where('isDefault', true)->where('enabled', true)->first();
    }

    /** @return array<string, mixed> */
    public static function view(CaptainRun $run): array
    {
        $calls = CaptainToolCall::query()->where('runId', $run->id)->orderBy('createdAt')->get();

        return [
            'runId' => $run->id,
            'status' => $run->status,
            'kind' => $run->kind,
            'assistantId' => $run->assistantId,
            'error' => $run->error,
            'createdAt' => $run->createdAt?->toIso8601String(),
            'pending' => $calls->where('status', 'PENDING_APPROVAL')->map(static fn (CaptainToolCall $c) => [
                'callId' => $c->callId,
                'name' => $c->name,
                'kind' => $c->kind,
                'arguments' => is_array($c->arguments) ? $c->arguments : [],
            ])->values()->all(),
            'calls' => $calls->map(static fn (CaptainToolCall $c) => [
                'callId' => $c->callId,
                'name' => $c->name,
                'kind' => $c->kind,
                'status' => $c->status,
                'error' => $c->error,
            ])->all(),
        ];
    }
}
