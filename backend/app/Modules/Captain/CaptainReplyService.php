<?php

namespace App\Modules\Captain;

use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Models\CaptainAssistant;
use App\Models\CaptainMcpServer;
use App\Models\CaptainSession;
use App\Models\SupportContact;
use App\Models\SupportConversation;
use App\Models\SupportInbox;
use App\Models\SupportMessage;
use App\Modules\Captain\Engine\CaptainEngine;
use App\Modules\Support\SupportAnsweringService;
use App\Modules\Support\SupportConversationsService;
use App\Modules\Support\SupportEvents;
use App\Modules\Support\SupportMedia;
use App\Modules\Support\SupportNotifier;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * O Captain responde no Atendimento (como o Captain::Conversation::ResponseBuilderJob do Chatwoot): a mensagem
 * comum de uma conversa em atendimento automático, numa caixa (WhatsApp ou widget) com assistente, vai para o job
 * `captain.reply` em vez de ir direto para a equipe.
 *
 * - Uma sessão do agente gerenciado por conversa, com o teto de gasto das configurações. A primeira mensagem da
 *   sessão leva o contexto (hora, contato, atributos e as últimas mensagens) como `system.message`.
 * - As respostas saem pelo canal da conversa com o autor AI ("Captain" na tela e no widget).
 * - `handoff` passa para a equipe (com o aviso de sempre); `resolve_conversation` encerra.
 * - Sem chave, acima do teto do mês, com a sessão no teto, com erro ou sem resposta, a conversa vai para a equipe
 *   como antes do Captain.
 */
class CaptainReplyService
{
    public const JOB = 'captain.reply';

    public const HISTORY = 30;

    public function __construct(
        private CaptainEngine $engine,
        private CaptainSettings $settings,
        private CaptainTools $tools,
        private CaptainAssistantsService $assistants,
        private SupportConversationsService $conversations,
        private SupportNotifier $notifier,
        private SupportEvents $events,
        private JobsService $jobs,
    ) {}

    /** Assistente da caixa da conversa (null: a caixa não usa o Captain). */
    public static function assistantFor(SupportConversation $c): ?CaptainAssistant
    {
        if (! $c->inboxId) {
            return null;
        }
        $id = SupportInbox::admin()->where('id', $c->inboxId)->value('captainAssistantId');

        return $id ? CaptainAssistant::admin()->where('id', $id)->first() : null;
    }

    public const JOB_FAQS = 'captain.faqs';

    /** Conversa encerrada numa caixa com "aprender com as conversas": FAQs pendentes daqui a 5 minutos. */
    public function conversationClosed(SupportConversation $c): void
    {
        $a = self::assistantFor($c);
        if (! $a || ! CaptainPrompt::config($a)['featureMemory'] || ! $this->settings->configured()) {
            return;
        }
        try {
            $this->jobs->enqueue(self::JOB_FAQS, ['conversationId' => $c->id], ['jobId' => 'captain-faqs-'.$c->id.'-'.($c->closedAt?->timestamp ?? time()), 'delay' => 300_000, 'attempts' => 2, 'removeOnComplete' => ['age' => 3600], 'removeOnFail' => ['age' => 86400]]);
        } catch (Throwable $e) {
            Log::warning('Captain: FAQs da conversa não enfileirados: '.$e->getMessage());
        }
    }

    /** O Captain assume a mensagem (chamado pelo Atendimento antes de mandar para a equipe). */
    public function take(SupportConversation $c, SupportMessage $m): bool
    {
        if (! $this->settings->configured() || ! self::assistantFor($c)) {
            return false;
        }
        if (CaptainAssistantsService::monthCostCents() >= $this->settings->monthlyLimitCents()) {
            return false;
        }
        try {
            $this->jobs->enqueue(self::JOB, ['conversationId' => $c->id, 'messageId' => $m->id], [
                'jobId' => 'captain-reply-'.$m->id,
                'attempts' => 1,
                'removeOnComplete' => ['age' => 3600],
                'removeOnFail' => ['age' => 86400],
            ]);
        } catch (Throwable $e) {
            Log::warning('Captain: resposta não enfileirada: '.$e->getMessage());

            return false;
        }

        return true;
    }

    /**
     * Job `captain.reply`.
     *
     * @param  array{conversationId: string, messageId: string}  $data
     */
    public function replyJob(array $data): string
    {
        $m = SupportMessage::admin()->where('id', (string) $data['messageId'])->first();
        if (! $m || $m->direction !== 'IN') {
            return 'SKIPPED';
        }

        return Cache::lock('captain:reply:'.$m->conversationId, 300)->block(240, function () use ($m) {
            $c = $this->conversations->find($m->conversationId);

            return $this->reply($c, $m);
        });
    }

    private function fallback(SupportConversation $c, SupportMessage $m, string $why): string
    {
        $this->events->log($c, 'captain.fallback', ['motivo' => mb_substr($why, 0, 200)]);
        app(SupportAnsweringService::class)->captainFallback($c->refresh(), $m);

        return 'FALLBACK';
    }

    public function reply(SupportConversation $c, SupportMessage $m): string
    {
        // A equipe assumiu (ou a pessoa pediu a equipe) enquanto a mensagem esperava: nada do Captain.
        if ($c->mode !== 'AI') {
            return 'SKIPPED';
        }
        $a = self::assistantFor($c);
        if (! $a || ! $this->settings->configured()) {
            return $this->fallback($c, $m, 'Captain desligado');
        }
        if (CaptainAssistantsService::monthCostCents() >= $this->settings->monthlyLimitCents()) {
            return $this->fallback($c, $m, 'Teto do mês do Captain atingido');
        }
        $channel = $this->conversations->channel($c);
        if (! $channel->ready() || $channel->replyBlocked($c)) {
            return $this->fallback($c, $m, 'Canal sem resposta livre');
        }
        $session = null;
        try {
            if (! $a->syncedAt || ! $a->anthropicAgentId) {
                $a = $this->assistants->sync($a);
            }
            $session = CaptainSession::admin()->where('conversationId', $c->id)->first();
            $events = [];
            if (! $session || $session->agentVersion !== $a->anthropicAgentVersion) {
                $session = $this->openSession($a, $c, $session);
                $events[] = ['type' => 'system.message', 'content' => [['type' => 'text', 'text' => $this->context($a, $c, $m)]]];
            }
            $events[] = ['type' => 'user.message', 'content' => [['type' => 'text', 'text' => self::messageText($m)]]];
            $this->conversations->markRead($c, true);
            $effects = [];
            $result = $this->engine->run($session->anthropicSessionId, $events, function (string $name, array $input) use ($a, $c, &$effects) {
                return $this->tools->execute($a, $c, $name, $input, $effects);
            });
        } catch (Throwable $e) {
            Log::warning('Captain: falha na resposta', ['conversation' => $c->id, 'error' => $e->getMessage()]);
            $session?->update(['lastError' => mb_substr($e->getMessage(), 0, 500)]);

            return $this->fallback($c, $m, 'Falha no Captain');
        }

        $c->refresh();
        $session->update([
            // list_cost é o acumulado da sessão na Anthropic.
            'costCents' => max($session->costCents, (int) ($result['costCents'] ?? 0)),
            'inputTokens' => $session->inputTokens + $result['inputTokens'],
            'outputTokens' => $session->outputTokens + $result['outputTokens'],
            'lastError' => $result['error'],
        ]);
        // A equipe assumiu durante a resposta: o texto do Captain não sai.
        if ($c->mode !== 'AI') {
            return 'SKIPPED';
        }
        $cfg = CaptainPrompt::config($a);
        $sent = 0;
        foreach ($result['messages'] as $text) {
            $channel->sendText($c, $channel->format($text), ['author' => 'AI', 'senderId' => null, 'action' => 'captain_reply']);
            $sent++;
        }
        if (isset($effects['handoff'])) {
            if ($sent === 0 && $cfg['handoffMessage'] !== '') {
                $channel->sendText($c, $channel->format($cfg['handoffMessage']), ['author' => 'AI', 'senderId' => null, 'action' => 'captain_handoff']);
                $sent++;
            }
            $switched = $this->conversations->handoff($c, 'Captain: '.$effects['handoff']);
            $this->notifier->notify($c->refresh(), $m, $switched, 'handoff');
            $session->update(['replies' => $session->replies + $sent, 'handoffs' => $session->handoffs + 1]);
            app(SupportAnsweringService::class)->queuePush($c, $m);

            return 'CAPTAIN_HANDOFF';
        }
        if (isset($effects['resolve'])) {
            if ($sent === 0 && $cfg['resolutionMessage'] !== '') {
                $channel->sendText($c, $channel->format($cfg['resolutionMessage']), ['author' => 'AI', 'senderId' => null, 'action' => 'captain_resolve']);
                $sent++;
            }
            $this->conversations->close($c, 'Captain: '.$effects['resolve']);
            $session->update(['replies' => $session->replies + $sent]);

            return 'CAPTAIN_RESOLVED';
        }
        $session->update(['replies' => $session->replies + $sent]);
        if ($sent === 0) {
            $why = match ($result['stop']) {
                'budget_reached' => 'Teto de gasto da conversa atingido',
                'timeout' => 'O Captain demorou demais',
                'refusal' => 'O Captain recusou a resposta',
                default => $result['error'] ? 'Erro do Captain' : 'O Captain não respondeu',
            };
            $session->update(['handoffs' => $session->handoffs + 1]);

            return $this->fallback($c, $m, $why);
        }

        return 'CAPTAIN';
    }

    private function openSession(CaptainAssistant $a, SupportConversation $c, ?CaptainSession $old): CaptainSession
    {
        $env = $this->engine->environment($this->settings->environmentId());
        if ($env !== $this->settings->environmentId()) {
            $this->settings->saveEnvironmentId($env);
        }
        $id = $this->engine->createSession((string) $a->anthropicAgentId, (int) $a->anthropicAgentVersion, $env, [
            'budgetCents' => $this->settings->sessionBudgetCents(),
            'vaultIds' => self::vaults($a),
            'title' => 'Atendimento '.$c->id,
            'metadata' => ['app' => 'orvya-captain', 'conversationId' => $c->id, 'assistantId' => $a->id],
        ]);
        if ($old) {
            // Nova versão do agente: a sessão recomeça; o gasto anterior continua somado.
            $old->update(['anthropicSessionId' => $id, 'agentVersion' => $a->anthropicAgentVersion, 'assistantId' => $a->id]);

            return $old->refresh();
        }

        return CaptainSession::admin()->create(['assistantId' => $a->id, 'conversationId' => $c->id, 'anthropicSessionId' => $id, 'agentVersion' => $a->anthropicAgentVersion]);
    }

    /** @return list<string> */
    private static function vaults(CaptainAssistant $a): array
    {
        return CaptainMcpServer::admin()->where('assistantId', $a->id)->where('enabled', true)->whereNotNull('anthropicVaultId')->pluck('anthropicVaultId')->unique()->values()->all();
    }

    private function context(CaptainAssistant $a, SupportConversation $c, SupportMessage $current): string
    {
        $inbox = $c->inboxId ? (string) SupportInbox::admin()->where('id', $c->inboxId)->value('name') : '';
        $contact = SupportContact::admin()->where('id', $c->contactId)->first();
        $text = CaptainPrompt::context($c, $contact, $inbox, CaptainPrompt::config($a)['featureContactAttributes']);
        $history = SupportMessage::admin()->where('conversationId', $c->id)->where('seq', '<', $current->seq)->where('status', '!=', 'failed')
            ->orderByDesc('seq')->limit(self::HISTORY)->get()->reverse();
        $lines = [];
        foreach ($history as $h) {
            $who = $h->direction === 'IN' ? 'Customer' : match ($h->author) {
                'AI' => 'Assistant',
                'TEAM' => 'Support agent',
                default => 'Automatic message',
            };
            $lines[] = $who.': '.mb_substr(self::messageText($h), 0, 1000);
        }
        if ($lines) {
            $text .= "\n\n# Earlier Messages\nThe conversation so far, before the customer's latest message:\n".implode("\n", $lines);
        }

        return $text;
    }

    /** Texto da mensagem para o agente (anexos viram uma indicação). */
    public static function messageText(SupportMessage $m): string
    {
        $body = trim((string) ($m->body ?? ''));
        if ($m->type !== 'text') {
            $label = SupportMedia::TYPE_LABELS[$m->type] ?? $m->type;
            $body = '[The customer sent: '.$label.']'.($body !== '' ? ' '.$body : '');
        }

        return $body !== '' ? mb_substr($body, 0, 4000) : '[empty message]';
    }

    // ---------------------------------------------------------------- playground

    /**
     * Playground do Super Admin: a mesma configuração do assistente, numa sessão própria por pessoa (guardada por 2
     * horas). As ferramentas que mudam a conversa só dizem o que fariam.
     *
     * @return array{messages: list<string>, tools: list<string>, effects: array<string, mixed>, costCents: int|null}
     */
    public function playground(CaptainAssistant $a, string $userId, string $text, bool $reset = false): array
    {
        if (! $this->settings->configured()) {
            throw Errors::rule('CAPTAIN_NOT_CONFIGURED', 'Salve a chave da API da Anthropic em Captain › Configurações.');
        }
        if (! $a->syncedAt || ! $a->anthropicAgentId) {
            $a = $this->assistants->sync($a);
        }
        $key = 'captain:playground:'.$a->id.':'.$userId;
        $sessionRowId = $reset ? null : Cache::get($key);
        $row = $sessionRowId ? CaptainSession::admin()->where('id', $sessionRowId)->where('agentVersion', $a->anthropicAgentVersion)->first() : null;
        if (! $row) {
            $env = $this->engine->environment($this->settings->environmentId());
            if ($env !== $this->settings->environmentId()) {
                $this->settings->saveEnvironmentId($env);
            }
            $sid = $this->engine->createSession((string) $a->anthropicAgentId, (int) $a->anthropicAgentVersion, $env, [
                'budgetCents' => $this->settings->sessionBudgetCents(),
                'vaultIds' => self::vaults($a),
                'title' => 'Playground '.$a->name,
                'metadata' => ['app' => 'orvya-captain', 'assistantId' => $a->id, 'playground' => '1'],
            ]);
            $row = CaptainSession::admin()->create(['assistantId' => $a->id, 'conversationId' => null, 'anthropicSessionId' => $sid, 'agentVersion' => $a->anthropicAgentVersion, 'playground' => true]);
        }
        Cache::put($key, $row->id, 7200);
        $effects = [];
        $result = $this->engine->run($row->anthropicSessionId, [['type' => 'user.message', 'content' => [['type' => 'text', 'text' => mb_substr($text, 0, 4000)]]]],
            function (string $name, array $input) use ($a, &$effects) {
                return $this->tools->execute($a, null, $name, $input, $effects);
            }, 120);
        $row->update([
            'costCents' => max($row->costCents, (int) ($result['costCents'] ?? 0)),
            'inputTokens' => $row->inputTokens + $result['inputTokens'],
            'outputTokens' => $row->outputTokens + $result['outputTokens'],
            'replies' => $row->replies + count($result['messages']),
            'lastError' => $result['error'],
        ]);
        if ($result['error'] && ! $result['messages']) {
            throw Errors::upstream('O Captain não respondeu: '.$result['error']);
        }

        return ['messages' => $result['messages'], 'tools' => $result['tools'], 'effects' => $effects, 'costCents' => $result['costCents']];
    }
}
