<?php

namespace App\Modules\Support;

use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Modules\Captain\CaptainReplyService;
use App\Modules\Support\Inbox\InboxSettings;
use App\Modules\Support\Inbox\WebsiteChannel;
use App\Modules\Support\Outreach\OutreachJourneys;
use App\Modules\Support\Outreach\OutreachService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * Resposta a uma mensagem recebida (job `support.answer`, pela fila, porque o webhook precisa responder rápido) e o
 * aviso à equipe. As respostas automáticas fixas ficam aqui; a mensagem comum de uma caixa com assistente do Captain
 * (Super Admin › Captain) vai para o job `captain.reply` (`CaptainReplyService`), que responde com IA e devolve para
 * a equipe quando não consegue:
 *
 * - "Falar com a equipe" (botão ou pedido claro): a conversa vai para a equipe sem ninguém atribuído ("Aguardando a
 *   equipe"), a equipe recebe o aviso e a pessoa recebe o horário, com suporte@orvya.net como alternativa.
 * - Com a equipe atendendo, nada automático sai; aguardando a equipe, só o aviso agrupado.
 * - Nota do atendimento: o agradecimento. Pedido para parar e botões dos avisos automáticos: ver `optOut` e
 *   `outreachReply`.
 * - Mensagem comum numa caixa com o Captain: o Captain responde (`CAPTAIN`).
 * - Mensagem comum sem o Captain: não recebe resposta automática (a confirmação de recebimento foi retirada em 11/2026) e passa a
 *   conversa para "Aguardando a equipe", com o motivo e o aviso na hora. A conversa fica na fila até alguém assumir,
 *   mesmo depois de aberta.
 * - Por conversa, no máximo AUTO_PER_HOUR mensagens automáticas por hora, contra robôs em loop.
 * - Mensagem que fica para a equipe (TEAM_RESULTS) também vira push no app do iPhone (`SupportPush`).
 */
class SupportAnsweringService
{
    /** Intervalo mínimo entre duas respostas ao pedido de falar com a equipe (salvo quando a conversa muda). */
    public const HANDOFF_REPLY_HOURS = 12;

    public const AUTO_PER_HOUR = 3;

    /** Mensagens automáticas em resposta a quem escreve (contam no limite por hora). */
    public const AUTO_ACTIONS = ['handoff_reply', 'rating_thanks', 'optout_reply', 'outreach_reply', 'away_reply'];

    /** Intervalo mínimo entre duas mensagens de fora do horário no widget. */
    public const AWAY_REPLY_HOURS = 12;

    /** Desfechos em que a mensagem fica para a equipe (e vira push no app do iPhone de quem atende). */
    public const TEAM_RESULTS = ['TEAM', 'HANDOFF', 'QUEUED', 'NOTIFIED'];

    /** Motivo do "Aguardando a equipe" quando a mensagem comum passa a conversa para a equipe. */
    public const QUEUE_REASON = 'Nova mensagem';

    public function __construct(
        private SupportConversationsService $conversations,
        private SupportNotifier $notifier,
        private SupportSettings $settings,
        private OutreachService $outreach,
        private SupportEvents $events,
        private SupportPush $push,
        private CaptainReplyService $captain,
    ) {}

    public static function handoffText(string $hours): string
    {
        return "Certo, a sua conversa foi passada para a equipe do *Orvya*. Ela responde por aqui em {$hours}. Se preferir, escreva para ".SupportSettings::SUPPORT_EMAIL.'.';
    }

    public const RATING_THANKS = 'Obrigado pela avaliação!';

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
            $this->markAnswered($c, $m);
            // A mensagem que fica para a equipe também vira push no iPhone de quem atende (relido depois do desfecho:
            // assumida, só para quem atende; na fila, para a equipe).
            if (in_array($result, self::TEAM_RESULTS, true)) {
                $this->push->queue($c->refresh(), $m);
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
                $this->away($c, $channel);
            }

            return 'TEAM';
        }
        if ($m->intent === 'rating') {
            $this->auto($c, $channel, self::RATING_THANKS, 'rating_thanks');

            return 'RATING';
        }
        if ($this->captain->take($c, $m)) {
            return 'CAPTAIN';
        }

        return $this->toTeam($c, $m, $channel);
    }

    /** O Captain não respondeu: a mensagem fica para a equipe, como sem o Captain (com o push de quem atende). */
    public function captainFallback(SupportConversation $c, SupportMessage $m): string
    {
        $result = $this->toTeam($c, $m);
        $this->push->queue($c->refresh(), $m);

        return $result;
    }

    /** Push para quem atende depois que o Captain passou a conversa para a equipe. */
    public function queuePush(SupportConversation $c, SupportMessage $m): void
    {
        $this->push->queue($c->refresh(), $m);
    }

    /**
     * Widget fora do horário da caixa: a mensagem de ausência, no máximo uma a cada AWAY_REPLY_HOURS horas (só com a
     * mensagem preenchida nos ajustes da caixa).
     */
    private function away(SupportConversation $c, SupportChannel $channel): void
    {
        if (! $channel instanceof WebsiteChannel || ! ($inbox = WebsiteChannel::inbox($c)) || InboxSettings::online($inbox)) {
            return;
        }
        $text = InboxSettings::of($inbox)['awayMessage'];
        if ($text !== '' && ! $this->recent($c, 'away_reply', self::AWAY_REPLY_HOURS)) {
            $this->auto($c, $channel, $text, 'away_reply');
        }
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
     * atendendo). Com a equipe, o resto segue para ela; fora dela, "Já paguei" recebe os prazos de confirmação e
     * "Quero saber mais" passa para a equipe. Null: segue como mensagem comum.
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
     * Sem resposta automática: a mensagem fica para a equipe, que é avisada na hora. A conversa vai para "Aguardando a
     * equipe", com o motivo, e fica na fila até alguém assumir.
     */
    private function toTeam(SupportConversation $c, SupportMessage $m, ?SupportChannel $channel = null): string
    {
        $queued = $this->conversations->handoff($c, self::QUEUE_REASON);
        $this->notifier->notify($c, $m, $queued);
        $this->away($c, $channel ?? $this->conversations->channel($c));

        return $queued ? 'QUEUED' : 'NOTIFIED';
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
