<?php

namespace App\Modules\Support\Assistant;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Context\RequestCtx;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Shared\Permissions;
use App\Models\Membership;
use App\Models\PlatformInvoice;
use App\Models\SupportAction;
use App\Models\SupportConversation;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Office\MembersService;
use App\Modules\Subscription\InvoicesAdminService;
use App\Modules\Support\Site\SiteChatChannel;
use App\Modules\Support\SupportEvents;
use App\Modules\Support\SupportNotifier;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use RuntimeException;
use Throwable;

/**
 * Ações do assistente: preparar, confirmar e executar.
 *
 * 1. A IA prepara (`preparar_acao`): o servidor confere a identidade (confirmada há menos de 1 h), a permissão (a mesma
 *    regra da tela), a situação e os limites, e grava a ação pendente (vale TTL_MINUTES).
 * 2. A resposta sai com os botões Confirmar e Cancelar (id da ação no payload); sem botão, vale um "sim" logo em seguida,
 *    conferido pelo servidor.
 * 3. A confirmação executa pelo mesmo service da tela, como o usuário confirmado, uma vez só (troca atômica PENDING →
 *    CONFIRMED e `idempotencyKey` único), com a origem "assistente" na auditoria e o evento na conversa.
 *
 * Nunca pelo chat: mudar plano, preço, ciclo ou cupom, cancelar assinatura, excluir escritório, usuário ou dados,
 * trocar e-mail, senha ou celular, mudar perfil ou permissões, exportar dados, nada de processos, documentos,
 * financeiro ou portal, nem ações do Super Admin. Pedidos assim viram "registrar pedido": protocolo por e-mail, aviso à
 * equipe e marca na conversa; quem executa é a equipe.
 */
final class SupportActionsService
{
    public const TTL_MINUTES = 10;

    public const TYPES = [
        'resend_invite' => 'Reenviar o convite',
        'invoice_copy' => 'Enviar a segunda via da fatura',
        'register_request' => 'Registrar pedido',
    ];

    /** Pedidos que a equipe executa; os de plano, reembolso e exclusão pedem o administrador do escritório. */
    public const REQUESTS = [
        'cancelar_plano' => ['label' => 'Cancelar o plano', 'admin' => true],
        'trocar_plano' => ['label' => 'Trocar de plano', 'admin' => true],
        'reembolso' => ['label' => 'Reembolso', 'admin' => true],
        'excluir_escritorio' => ['label' => 'Excluir o escritório', 'admin' => true],
        'negociar_fatura' => ['label' => 'Negociar fatura em atraso', 'admin' => true],
        'lgpd' => ['label' => 'Pedido sobre dados pessoais (LGPD)', 'admin' => false],
    ];

    public function __construct(
        private SupportEvents $events,
        private AuditService $audit,
        private MailService $mail,
        private SupportNotifier $notifier,
    ) {}

    /** Ação pendente mais recente da conversa, ainda no prazo. */
    public function pending(SupportConversation $c): ?SupportAction
    {
        return SupportAction::admin()->where('conversationId', $c->id)->where('status', 'PENDING')->where('expiresAt', '>', Carbon::now())->orderByDesc('createdAt')->first();
    }

    public function prepare(SupportConversation $c, User $user, ?string $tenantId, string $type, ?string $target, string $summary, string $channel): SupportAction
    {
        // Uma pendente por vez: a anterior deixa de valer.
        SupportAction::admin()->where('conversationId', $c->id)->where('status', 'PENDING')->update(['status' => 'CANCELED']);
        $a = SupportAction::admin()->create([
            'conversationId' => $c->id, 'type' => $type, 'target' => $target, 'summary' => mb_substr($summary, 0, 300),
            'userId' => $user->id, 'tenantId' => $tenantId, 'channel' => $channel, 'status' => 'PENDING',
            'expiresAt' => Carbon::now()->addMinutes(self::TTL_MINUTES), 'idempotencyKey' => 'act_'.Str::random(32),
        ]);
        $this->events->log($c, 'support.actionPrepared', ['detalhe' => $a->summary]);

        return $a;
    }

    /**
     * Membro ativo (não cliente do portal) do escritório, com o contexto de permissões da tela.
     *
     * @return array{0: Membership, 1: MemberCtx}|null
     */
    public static function member(string $tenantId, string $userId): ?array
    {
        $m = Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->first();
        if (! $m) {
            return null;
        }
        $teams = TeamMember::admin()->where('tenantId', $tenantId)->where('userId', $userId)->pluck('teamId')->all();

        return [$m, MemberCtx::from($m, $teams)];
    }

    /** Escritório que bloqueia alterações (como o AuthGuard): suspenso, cancelado ou avaliação vencida. */
    public static function readOnly(Tenant $t): bool
    {
        return in_array((string) ($t->status->value ?? $t->status), ['SUSPENDED', 'CANCELED'], true)
            || ((string) ($t->status->value ?? $t->status) === 'TRIAL' && $t->trialEndsAt && $t->trialEndsAt->lt(Carbon::now()));
    }

    /**
     * Confirma (yes) ou cancela a ação pelo clique ou pela resposta. Devolve o desfecho para a IA escrever a confirmação
     * (ou para a mensagem fixa, com a IA desligada).
     *
     * @return array{status: string, texto: string}
     */
    public function confirm(SupportConversation $c, string $actionId, bool $yes): array
    {
        $a = SupportAction::admin()->where('id', $actionId)->where('conversationId', $c->id)->first();
        if (! $a) {
            return ['status' => 'NOT_FOUND', 'texto' => 'Não encontrei essa ação nesta conversa.'];
        }
        if ($a->status === 'EXECUTED') {
            return ['status' => 'ALREADY', 'texto' => 'Esta ação já foi feita: '.$a->summary.'.'];
        }
        if ($a->status !== 'PENDING') {
            return ['status' => $a->status, 'texto' => match ($a->status) {
                'CANCELED' => 'Esta ação foi cancelada.',
                'EXPIRED' => 'O prazo para confirmar esta ação acabou.',
                'FAILED' => 'Esta ação não pôde ser feita.',
                default => 'Esta ação já está sendo feita.',
            }];
        }
        if ($a->expiresAt->lte(Carbon::now())) {
            SupportAction::admin()->where('id', $a->id)->where('status', 'PENDING')->update(['status' => 'EXPIRED']);

            return ['status' => 'EXPIRED', 'texto' => 'O prazo de '.self::TTL_MINUTES.' minutos para confirmar terminou. Se ainda quiser, peça de novo.'];
        }
        if (! $yes) {
            SupportAction::admin()->where('id', $a->id)->where('status', 'PENDING')->update(['status' => 'CANCELED']);
            $this->events->log($c, 'support.actionCanceled', ['detalhe' => $a->summary]);

            return ['status' => 'CANCELED', 'texto' => 'Combinado, a ação foi cancelada: '.$a->summary.'.'];
        }
        // Troca atômica: um clique duplo ou duas abas não executam duas vezes.
        if (! SupportAction::admin()->where('id', $a->id)->where('status', 'PENDING')->where('expiresAt', '>', Carbon::now())->update(['status' => 'CONFIRMED', 'confirmedAt' => Carbon::now()])) {
            return $this->confirm($c, $actionId, true);
        }
        try {
            $result = $this->execute($c->refresh(), $a->refresh());
            SupportAction::admin()->where('id', $a->id)->update(['status' => 'EXECUTED', 'executedAt' => Carbon::now(), 'result' => $result]);
            $this->events->log($c, 'support.actionExecuted', ['detalhe' => $a->summary]);

            return ['status' => 'EXECUTED', 'texto' => (string) ($result['texto'] ?? 'Feito: '.$a->summary.'.')];
        } catch (Throwable $e) {
            $reason = $e instanceof RuntimeException ? $e->getMessage() : 'falha interna';
            if (! $e instanceof RuntimeException) {
                Log::warning('Atendimento: ação do assistente falhou', ['action' => $a->id, 'type' => $a->type, 'error' => $e->getMessage()]);
            }
            SupportAction::admin()->where('id', $a->id)->update(['status' => 'FAILED', 'result' => ['erro' => mb_substr($reason, 0, 300)]]);

            return ['status' => 'FAILED', 'texto' => 'Não consegui fazer a ação: '.mb_substr($reason, 0, 300)];
        }
    }

    /**
     * Executa como o usuário confirmado, conferindo tudo de novo (a permissão pode ter mudado desde o preparo).
     *
     * @return array<string, mixed>
     */
    private function execute(SupportConversation $c, SupportAction $a): array
    {
        $user = SupportVerificationService::verifiedUser($c, SupportVerificationService::ACTION_HOURS);
        if (! $user || $user->id !== $a->userId) {
            throw new RuntimeException('a identidade precisa ser confirmada de novo (vale 1 hora para ações). Peça um novo código.');
        }
        if ($a->type === 'register_request') {
            return $this->registerRequest($c, $a, $user);
        }
        $tenant = $a->tenantId ? Tenant::admin()->where('id', $a->tenantId)->whereNull('deletedAt')->first() : null;
        $member = $tenant ? self::member($tenant->id, $user->id) : null;
        if (! $tenant || ! $member) {
            throw new RuntimeException('a pessoa não participa mais deste escritório.');
        }
        [, $ctx] = $member;
        $need = $a->type === 'invoice_copy' ? 'plan.manage' : 'admin.access';
        if (! Permissions::can($ctx, $need)) {
            throw new RuntimeException('esta ação pede o perfil de administrador do escritório, e a pessoa não tem mais esse acesso.');
        }
        if ($a->type === 'resend_invite' && self::readOnly($tenant)) {
            throw new RuntimeException('o escritório está em modo somente leitura: regularize a assinatura antes.');
        }

        return $this->asUser($c, $a, $user, $tenant->id, $ctx, function () use ($a, $tenant) {
            if ($a->type === 'resend_invite') {
                $m = Membership::query()->where('id', (string) $a->target)->where('tenantId', $tenant->id)->first();
                if (! $m) {
                    throw new RuntimeException('o convite não existe mais.');
                }
                app(MembersService::class)->resendInvite($m->id);

                return ['texto' => 'Convite reenviado. O novo link vale 7 dias e o anterior deixa de funcionar.'];
            }
            $inv = PlatformInvoice::admin()->where('id', (string) $a->target)->where('tenantId', $tenant->id)->first();
            if (! $inv) {
                throw new RuntimeException('a fatura não foi encontrada neste escritório.');
            }
            $sent = app(InvoicesAdminService::class)->resend($inv->id);

            return ['texto' => 'Segunda via enviada ao e-mail de cobrança do escritório.', 'envios' => count($sent['outboundIds'] ?? [])];
        });
    }

    /**
     * Executa $fn no contexto do usuário confirmado, como o AuthGuard montaria, com a origem "assistente" na auditoria
     * (o user-agent do registro identifica o canal e a conversa).
     *
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    private function asUser(SupportConversation $c, SupportAction $a, User $user, string $tenantId, MemberCtx $member, callable $fn): mixed
    {
        $ctx = new RequestCtx('assistant-'.$a->id, null, 'Assistente do Atendimento ('.$a->channel.', conversa '.$c->id.')');
        $ctx->userId = $user->id;
        $ctx->userName = $user->name;
        $ctx->platformRole = 'NONE';
        $ctx->tenantId = $tenantId;
        $ctx->member = $member;

        return Ctx::run($ctx, function () use ($fn, $a, $c) {
            $out = $fn();
            $this->audit->log(['action' => 'support.assistant.'.$a->type, 'entity' => 'SupportAction', 'entityId' => $a->id, 'after' => ['origem' => 'assistente', 'canal' => $a->channel, 'conversa' => $c->id, 'resumo' => $a->summary]], 'admin');

            return $out;
        });
    }

    /** Pedido para a equipe executar: protocolo por e-mail à pessoa, aviso à equipe e marca na conversa. */
    private function registerRequest(SupportConversation $c, SupportAction $a, User $user): array
    {
        $kind = self::REQUESTS[(string) $a->target] ?? null;
        if (! $kind) {
            throw new RuntimeException('tipo de pedido desconhecido.');
        }
        $tenant = $a->tenantId ? Tenant::admin()->where('id', $a->tenantId)->first(['id', 'name']) : null;
        if ($kind['admin']) {
            $member = $tenant ? self::member($tenant->id, $user->id) : null;
            if (! $member || ! Permissions::can($member[1], 'admin.access')) {
                throw new RuntimeException('este pedido pede o perfil de administrador do escritório.');
            }
        }
        $protocol = 'AT-'.Carbon::now(AssistantUsage::TZ)->format('ymd').'-'.strtoupper(Str::random(5));
        $rows = array_values(array_filter([
            ['Protocolo', $protocol],
            ['Pedido', $kind['label']],
            $tenant ? ['Escritório', (string) $tenant->name] : null,
            ['Detalhes', $a->summary],
        ]));
        $this->mail->send([
            'to' => $user->email,
            'subject' => 'Pedido registrado no atendimento do Orvya ('.$protocol.')',
            'template' => 'support.request',
            'html' => MailTemplates::mailTemplate('support.request', 'Recebemos o seu pedido',
                '<p>O seu pedido foi registrado no atendimento do Orvya '.($c->channel === SiteChatChannel::KEY ? SiteChatChannel::via($c).'. A equipe confere e responde no chat ou por e-mail.' : 'pelo WhatsApp. A equipe confere e responde por aqui ou por e-mail.').'</p>'
                .MailTemplates::mailDetails($rows)
                .'<p>Guarde o número do protocolo. Se não foi você que fez este pedido, responda a este e-mail ou escreva para suporte@orvya.net.</p>'),
        ]);
        $this->notifier->notify($c, null, true, 'request');
        $this->events->log($c, 'support.requestRegistered', ['detalhe' => $kind['label'].' · protocolo '.$protocol]);
        $this->audit->log(['action' => 'support.assistant.register_request', 'entity' => 'SupportAction', 'entityId' => $a->id, 'tenantId' => $tenant?->id, 'after' => ['origem' => 'assistente', 'canal' => $a->channel, 'conversa' => $c->id, 'pedido' => (string) $a->target, 'protocolo' => $protocol]]);

        return ['texto' => "Pedido registrado com o protocolo {$protocol}. O comprovante foi para o e-mail da conta e a equipe vai conferir e responder.", 'protocolo' => $protocol];
    }
}
