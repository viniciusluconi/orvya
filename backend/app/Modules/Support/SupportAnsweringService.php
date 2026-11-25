<?php

namespace App\Modules\Support;

use App\Core\Services\SettingsService;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Modules\Support\Assistant\AssistantSettings;
use App\Modules\Support\Assistant\AssistantUsage;
use App\Modules\Support\Assistant\SupportActionsService;
use App\Modules\Support\Assistant\SupportAssistant;
use App\Modules\Support\Outreach\OutreachJourneys;
use App\Modules\Support\Outreach\OutreachService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * Resposta a uma mensagem recebida (job `support.answer`, pela fila, porque o webhook precisa responder rápido) e o
 * aviso à equipe.
 *
 * - "Falar com a equipe" (botão ou pedido claro, também sem IA e com a IA fora do ar): a conversa vai para a equipe sem
 *   ninguém atribuído ("Aguardando a equipe"), a equipe recebe o aviso e a pessoa recebe o horário, com
 *   suporte@orvya.net como alternativa.
 * - Com a equipe atendendo, nada automático sai; aguardando a equipe, só o aviso agrupado.
 * - Botão Confirmar/Cancelar de uma ação do assistente (ou o "sim" logo depois): o servidor confere e executa
 *   (SupportActionsService); a IA escreve a confirmação ou, sem ela, sai o desfecho em texto fixo.
 * - Assistente de IA ativo: a resposta vai para a fila própria (SupportAssistant), com a espera que junta mensagens
 *   seguidas. Se a IA falhar, estiver no teto do dia ou desligada no meio do caminho, `fallback` deixa a mensagem para
 *   a equipe e a avisa: na falha passageira, a conversa continua com a IA; no teto ou desligada, vai para "Aguardando
 *   a equipe" (para o botão de uma ação confirmada, sai o desfecho em texto fixo; o teto avisa a equipe uma vez por
 *   dia). Se o worker cair no meio da resposta, `recoverStuck` (a cada 5 min) faz o mesmo com a mensagem que ficou sem
 *   resposta.
 * - Sem a IA (desligada, não pronta ou pausada pelo teto do dia): a mensagem comum não recebe resposta automática (a
 *   confirmação de recebimento foi retirada em 11/2026) e passa a conversa para "Aguardando a equipe", com o motivo e
 *   o aviso na hora. A conversa fica na fila até alguém assumir, mesmo depois de aberta.
 * - Canal que não aceita o assistente (`capabilities()['assistant']` false: o chat do site com as respostas com IA
 *   desligadas nos ajustes): a IA não responde, mesmo ligada para o WhatsApp; valem só as respostas automáticas sem IA
 *   e a passagem para a equipe, como com a IA desligada. Com a chave do site ligada, o site segue como o WhatsApp.
 * - Por conversa, no máximo AUTO_PER_HOUR mensagens automáticas por hora, contra robôs em loop.
 */
class SupportAnsweringService
{
    /** Intervalo mínimo entre duas respostas ao pedido de falar com a equipe (salvo quando a conversa muda). */
    public const HANDOFF_REPLY_HOURS = 12;

    public const AUTO_PER_HOUR = 3;

    /** Mensagens automáticas em resposta a quem escreve (contam no limite por hora). */
    public const AUTO_ACTIONS = ['handoff_reply', 'rating_thanks', 'action_reply', 'optout_reply', 'outreach_reply'];

    public function __construct(
        private SupportConversationsService $conversations,
        private SupportNotifier $notifier,
        private SupportSettings $settings,
        private SupportAssistant $assistant,
        private SupportActionsService $actions,
        private AssistantSettings $assistantSettings,
        private AssistantUsage $usage,
        private SettingsService $globals,
        private OutreachService $outreach,
        private SupportEvents $events,
    ) {}

    public static function handoffText(string $hours): string
    {
        return "Certo, a sua conversa foi passada para a equipe do *Orvya*. Ela responde por aqui em {$hours}. Se preferir, escreva para ".SupportSettings::SUPPORT_EMAIL.'.';
    }

    public const RATING_THANKS = 'Obrigado pela avaliação!';

    /** Mensagem no atendimento automático sem resposta há este tempo: o worker caiu ou estourou o prazo. */
    public const STUCK_MINUTES = 5;

    /** Desfechos em que a mensagem ainda espera a resposta da IA (não marca como respondida aqui). */
    private const WAITING_AI = ['AI', 'ACTION_AI'];

    /** @return string desfecho (para o registro do job) */
    public function answer(string $messageId): string
    {
        $m = SupportMessage::admin()->where('id', $messageId)->first();
        if (! $m || $m->direction !== 'IN' || $m->answered) {
            return 'SKIPPED';
        }

        // Uma resposta por vez em cada conversa: mensagens seguidas não disparam respostas em paralelo.
        return Cache::lock('support:answer:'.$m->conversationId, 90)->block(30, function () use ($m) {
            $m->refresh();
            if ($m->answered) {
                return 'SKIPPED';
            }
            $c = $this->conversations->find($m->conversationId);
            $result = $this->decide($c, $m);
            if (! in_array($result, self::WAITING_AI, true)) {
                $this->markAnswered($c, $m);
            }

            return $result;
        });
    }

    private function markAnswered(SupportConversation $c, SupportMessage $m): void
    {
        $m->update(['answered' => true]);
        SupportConversation::admin()->where('id', $c->id)->where(static fn ($q) => $q->whereNull('answeredSeq')->orWhere('answeredSeq', '<', $m->seq))->update(['answeredSeq' => $m->seq]);
    }

    private function decide(SupportConversation $c, SupportMessage $m): string
    {
        $channel = $this->conversations->channel($c);
        if ($m->intent === 'optout') {
            return $this->optOut($c, $channel, $m);
        }
        if ($m->intent === 'outreach' && ($result = $this->outreachReply($c, $channel, $m)) !== null) {
            return $result;
        }
        if ($m->intent === 'handoff') {
            $switched = $this->conversations->handoff($c, 'A pessoa pediu para falar com a equipe');
            $c->refresh();
            if (! $switched && $c->assignedToId) {
                return 'TEAM'; // alguém da equipe já atende: a mensagem segue para ela
            }
            if ($switched || ! $this->recent($c, 'handoff_reply', self::HANDOFF_REPLY_HOURS)) {
                $this->auto($c, $channel, self::handoffText($this->settings->hours()), 'handoff_reply');
            }
            $this->notifier->notify($c, $m, $switched, 'handoff');

            return 'HANDOFF';
        }
        if ($c->mode === 'HUMAN') {
            if (! $c->assignedToId) {
                $this->notifier->notify($c, $m);
            }

            return 'TEAM';
        }
        if ($m->intent === 'rating') {
            $this->auto($c, $channel, self::RATING_THANKS, 'rating_thanks');

            return 'RATING';
        }
        if ($m->intent === 'action') {
            $reply = is_array($m->interactive) && isset($m->interactive['id']) && is_string($m->interactive['id']) ? SupportIntents::parseAction($m->interactive['id']) : null;
            $pending = $reply ? null : $this->actions->pending($c);
            $outcome = $reply
                ? $this->actions->confirm($c, $reply[0], $reply[1])
                : ($pending ? $this->actions->confirm($c, $pending->id, SupportIntents::isYes($m->body)) : ['status' => 'NOT_FOUND', 'texto' => 'Não há ação esperando confirmação nesta conversa.']);
            if ($this->aiFor($c)) {
                $this->assistant->enqueue($m, $outcome);

                return 'ACTION_AI';
            }
            $this->auto($c, $channel, $outcome['texto'], 'action_reply');

            return 'ACTION';
        }
        if ($this->aiFor($c)) {
            $this->assistant->enqueue($m);

            return 'AI';
        }
        if (self::aiChannel($channel) && $this->assistantSettings->get()['enabled'] && ! $this->assistantSettings->issues() && $this->assistantSettings->overBudget()) {
            $this->budgetNotice();
        }

        return $this->toTeam($c, $m);
    }

    /**
     * O canal aceita o assistente de IA. O chat do site só aceita com as respostas com IA ligadas nos ajustes (antes,
     * a Política de Privacidade precisa cobrir a IA no site); sem elas, lá valem só as respostas automáticas sem IA e
     * a passagem para a equipe, mesmo com o assistente ligado para o WhatsApp.
     */
    private static function aiChannel(SupportChannel $channel): bool
    {
        return (bool) ($channel->capabilities()['assistant'] ?? true);
    }

    /** O assistente responde esta conversa: ligado, pronto, dentro do teto e num canal que o aceita. */
    private function aiFor(SupportConversation $c): bool
    {
        return self::aiChannel($this->conversations->channel($c)) && $this->assistant->active();
    }

    /**
     * Pedido para parar as mensagens automáticas: grava a recusa do número (também com a equipe atendendo) e confirma.
     * O botão de parar de um aviso de marketing tira só as novidades; "PARAR" por escrito tira tudo, menos "parar
     * promoções".
     */
    private function optOut(SupportConversation $c, SupportChannel $channel, SupportMessage $m): string
    {
        $reply = SupportIntents::parseOutreach(self::replyId($m));
        if ($reply) {
            $o = $this->outreach->find($c, $reply[0]);
            $marketingOnly = ! $o || $o->category === 'MARKETING';
        } else {
            $marketingOnly = SupportIntents::optOutScope($m->body) === 'MARKETING';
        }
        $this->outreach->optOut($c, $marketingOnly);
        $this->events->log($c, 'support.optout', ['escopo' => $marketingOnly ? 'MARKETING' : 'ALL']);
        $this->auto($c, $channel, $marketingOnly ? OutreachService::OPTOUT_MARKETING_TEXT : OutreachService::OPTOUT_ALL_TEXT, 'optout_reply');

        return 'OPTOUT';
    }

    /**
     * Botão de um aviso automático. "Receber por e-mail" reenvia a fatura aos e-mails de cobrança (também com a equipe
     * atendendo). Com a equipe, o resto segue para ela; "Já paguei" e "Quero saber mais" vão para a IA, quando ativa,
     * com o aviso no histórico. Sem a IA: "Já paguei" recebe os prazos de confirmação e "Quero saber mais" passa para a
     * equipe. Null: segue como mensagem comum.
     */
    private function outreachReply(SupportConversation $c, SupportChannel $channel, SupportMessage $m): ?string
    {
        $reply = SupportIntents::parseOutreach(self::replyId($m));
        if (! $reply) {
            return null;
        }
        $o = $this->outreach->find($c, $reply[0]);
        if ($reply[1] === 'email') {
            $text = $this->outreach->emailInvoice($c, $o);
            if (str_starts_with($text, 'Pronto')) {
                $this->events->log($c, 'support.invoiceEmailed');
            }
            $this->auto($c, $channel, $text, 'outreach_reply');

            return 'OUTREACH';
        }
        if ($c->mode === 'HUMAN') {
            if (! $c->assignedToId) {
                $this->notifier->notify($c, $m);
            }

            return 'TEAM';
        }
        if ($this->aiFor($c)) {
            $this->assistant->enqueue($m);

            return 'AI';
        }
        if ($reply[1] === 'paid') {
            $this->auto($c, $channel, OutreachService::PAID_TEXT, 'outreach_reply');
            $this->notifier->notify($c, $m);

            return 'OUTREACH';
        }
        $switched = $this->conversations->handoff($c, 'Quer saber mais'.($o ? ': '.OutreachJourneys::label($o->journey) : ''));
        $this->auto($c, $channel, self::handoffText($this->settings->hours()), 'handoff_reply');
        $this->notifier->notify($c, $m, $switched, 'handoff');

        return 'HANDOFF';
    }

    private static function replyId(SupportMessage $m): ?string
    {
        return is_array($m->interactive) && isset($m->interactive['id']) && is_string($m->interactive['id']) ? $m->interactive['id'] : null;
    }

    /**
     * Sem resposta automática: a mensagem fica para a equipe, que é avisada na hora. Sem a IA (desligada, não pronta ou
     * pausada pelo teto do dia), a conversa vai para "Aguardando a equipe", com o motivo, e fica na fila até alguém
     * assumir. Na falha passageira da IA, ela continua no atendimento automático, para a IA responder a mensagem
     * seguinte.
     */
    private function toTeam(SupportConversation $c, SupportMessage $m, string $reason = 'message'): string
    {
        $queued = ! $this->aiFor($c) && $this->conversations->handoff($c, $this->queueReason($c));
        $this->notifier->notify($c, $m, $queued || $reason === 'ai_failed', $reason);

        return $queued ? 'QUEUED' : 'NOTIFIED';
    }

    /** Por que a IA não atende: o motivo do "Aguardando a equipe" na conversa e no evento. */
    private function queueReason(SupportConversation $c): string
    {
        if (! self::aiChannel($this->conversations->channel($c))) {
            return 'Chat do site (sem assistente de IA)';
        }
        if (! $this->assistantSettings->get()['enabled']) {
            return 'Assistente de IA desligado';
        }

        return $this->assistantSettings->issues() ? 'Assistente de IA não pronto' : 'Assistente de IA pausado pelo teto do dia';
    }

    /**
     * A IA não respondeu (falha, teto do dia ou desligada no meio do caminho): a mensagem fica para a equipe, que é
     * avisada, e fica como respondida. Com a IA ainda ativa (falha passageira), a conversa continua com ela; sem a IA,
     * vai para "Aguardando a equipe". Para o botão de uma ação, sai o desfecho dela em texto fixo. Chamado pelo job do
     * assistente e por `recoverStuck`.
     *
     * @param  array{status: string, texto: string}|null  $outcome  desfecho da ação que a pessoa confirmou
     */
    public function fallback(string $messageId, string $why, ?array $outcome = null): string
    {
        $m = SupportMessage::admin()->where('id', $messageId)->first();
        if (! $m || $m->direction !== 'IN') {
            return 'SKIPPED';
        }

        return Cache::lock('support:answer:'.$m->conversationId, 90)->block(30, function () use ($m, $why, $outcome) {
            $m->refresh();
            $c = $this->conversations->find($m->conversationId);
            if ($m->answered || ($c->answeredSeq !== null && (int) $c->answeredSeq >= (int) $m->seq) || $c->mode !== 'AI') {
                return 'SKIPPED';
            }
            if ($why === 'PAUSED') {
                $this->budgetNotice();
            }
            if ($outcome && isset($outcome['texto'])) {
                $this->auto($c, $this->conversations->channel($c), (string) $outcome['texto'], 'action_reply');
                $result = 'ACTION';
            } else {
                // No canal sem IA (o site com a IA desligada), a mensagem sem resposta vai à equipe como mensagem comum.
                $result = $this->toTeam($c, $m, $why === 'FAILED' && self::aiChannel($this->conversations->channel($c)) ? 'ai_failed' : 'message');
            }
            $this->markAnswered($c, $m);

            return $result;
        });
    }

    /**
     * Rede de segurança (agendador a cada 5 min): a mensagem do atendimento automático que ficou sem resposta (o worker
     * caiu ou estourou o prazo no meio da resposta) fica para a equipe, que é avisada, como em `fallback`. Pula a
     * conversa em que a IA ainda está escrevendo.
     *
     * @return int mensagens respondidas assim
     */
    public function recoverStuck(): int
    {
        $stuck = SupportMessage::admin()->where('direction', 'IN')->where('answered', false)->whereNotNull('intent')
            ->whereBetween('createdAt', [Carbon::now()->subDay(), Carbon::now()->subMinutes(self::STUCK_MINUTES)])
            ->whereHas('conversation', static fn ($q) => $q->where('mode', 'AI'))
            ->orderByDesc('seq')->limit(100)->get(['id', 'conversationId', 'seq']);
        $n = 0;
        foreach ($stuck->unique('conversationId') as $m) {
            $lock = Cache::lock('support:assistant:'.$m->conversationId, SupportAssistant::DEADLINE_SECONDS + 60);
            if (! $lock->get()) {
                continue;
            }
            try {
                if ($this->fallback($m->id, 'FAILED') !== 'SKIPPED') {
                    $n++;
                    SupportMessage::admin()->where('conversationId', $m->conversationId)->where('direction', 'IN')->where('seq', '<', $m->seq)->where('answered', false)->update(['answered' => true]);
                }
            } finally {
                $lock->release();
            }
        }

        return $n;
    }

    /** Teto diário do assistente atingido: um aviso por dia à equipe. */
    private function budgetNotice(): void
    {
        $today = Carbon::now(AssistantUsage::TZ)->format('Y-m-d');
        if ($this->globals->get(AssistantSettings::BUDGET_NOTICE) === $today) {
            return;
        }
        $this->globals->set(AssistantSettings::BUDGET_NOTICE, $today);
        $this->notifier->assistantPaused($this->assistantSettings->dailyBudget(), $this->usage->spentToday());
    }

    /** Já saiu uma mensagem automática desta ação na conversa nas últimas $hours horas. */
    private function recent(SupportConversation $c, string $action, int $hours): bool
    {
        return SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'OUT')->where('action', $action)
            ->where('status', '!=', 'failed')->where('createdAt', '>=', Carbon::now()->subHours($hours))->exists();
    }

    /**
     * Mensagem automática (autor SYSTEM), com o limite por hora e só quando o canal deixa (janela aberta, ligado).
     *
     * @param  array{type: 'button'|'list', buttons?: list<array{id: string, title: string}>}|null  $interactive
     */
    private function auto(SupportConversation $c, SupportChannel $channel, string $text, string $action, ?array $interactive = null): ?SupportMessage
    {
        if (! $channel->ready() || $channel->replyBlocked($c)) {
            return null;
        }
        // Só as respostas a mensagens recebidas contam (o pedido de nota é da equipe).
        $lastHour = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'OUT')->where('author', 'SYSTEM')
            ->whereIn('action', self::AUTO_ACTIONS)->where('createdAt', '>=', Carbon::now()->subHour())->count();
        if ($lastHour >= self::AUTO_PER_HOUR) {
            return null;
        }
        $meta = ['author' => 'SYSTEM', 'senderId' => null, 'action' => $action];

        return $interactive ? $channel->sendInteractive($c, $channel->format($text), $interactive, $meta) : $channel->sendText($c, $channel->format($text), $meta);
    }
}
