<?php

namespace App\Modules\Support;

use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Shared\Permissions;
use App\Core\Support\Phone;
use App\Models\InstallationState;
use App\Models\Membership;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\User;
use App\Modules\Support\Site\SiteChatChannel;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Aviso à equipe por e-mail (modelo `support.message`, categoria "Operação da plataforma"): quem escreveu, o usuário e
 * os escritórios ligados, a mensagem e o botão "Responder no Atendimento". Vai para quem está ativo, tem a área
 * Clientes e a permissão de responder. No máximo um e-mail por conversa a cada GROUP_MINUTES enquanto ninguém da equipe
 * responde (a resposta da equipe recomeça a contagem). No chat do site, o texto diz o canal e traz o e-mail informado
 * e a página em vez do celular; a pessoa não recebe e-mail nesta versão.
 */
class SupportNotifier
{
    public const GROUP_MINUTES = 30;

    public function __construct(private MailService $mail) {}

    /** @return list<string> e-mails de quem pode responder no Atendimento */
    public static function recipients(): array
    {
        $primary = InstallationState::admin()->where('id', 1)->value('firstSuperAdminId');
        $users = User::admin()->whereIn('platformRole', ['SUPER_ADMIN', 'SUPPORT'])->where('isActive', true)->get(['id', 'email', 'platformRole', 'platformAreas']);
        $out = [];
        foreach ($users as $u) {
            $access = ['platformAreas' => (array) ($u->platformAreas ?? []), 'isPrimarySuperAdmin' => $primary === $u->id];
            if (Permissions::hasPlatformPermission($u->platformRole, 'platform.support.reply', $access)) {
                $out[] = (string) $u->email;
            }
        }

        return array_values(array_unique(array_filter($out)));
    }

    /**
     * Avisa a equipe sobre a conversa. Sem `force`, respeita o agrupamento (a reserva do aviso é atômica: dois jobs ao
     * mesmo tempo não mandam dois e-mails). Devolve se o aviso saiu.
     */
    public function notify(SupportConversation $c, ?SupportMessage $m, bool $force = false, string $reason = 'message'): bool
    {
        $now = Carbon::now();
        $q = SupportConversation::admin()->where('id', $c->id);
        if (! $force) {
            $q->where(static fn ($w) => $w->whereNull('teamNotifiedAt')->orWhere('teamNotifiedAt', '<', $now->copy()->subMinutes(self::GROUP_MINUTES)));
        }
        if ($q->update(['teamNotifiedAt' => $now]) === 0) {
            return false;
        }
        try {
            $to = self::recipients();
            if (! $to) {
                return false;
            }
            $c->loadMissing('contact');
            $contact = $c->contact;
            $user = $contact?->userId ? User::admin()->where('id', $contact->userId)->first(['id', 'name', 'email']) : null;
            $title = $contact ? SupportContactsService::title($contact, $user) : 'Contato';
            $tenants = $user ? Membership::admin()->where('userId', $user->id)->where('status', 'ACTIVE')->with('tenant:id,name')->get()
                ->map(static fn ($ms) => ($ms->tenant?->name ?? '').($ms->isCustomerPortal ? ' (cliente do portal)' : ''))->filter()->unique()->values()->all() : [];
            // Chat do site: o e-mail, a conta e o telefone informados nas etapas (sem confirmação) e a página em que a
            // conversa começou; no chat dentro do app, o e-mail é o da conta logada.
            $origin = SiteChatChannel::origin($c);
            $site = $origin !== null;
            $app = ($origin['source'] ?? null) === 'app';
            $rows = array_values(array_filter([
                ['Quem escreveu', $title],
                $site
                    ? ['E-mail', ($contact?->email ?: 'Sem e-mail').($app ? ' (da conta logada no app)' : ' (informado no chat, sem confirmação)')]
                    : ['Celular', $contact?->phone ? Phone::formatE164($contact->phone) : ($contact?->username ? 'Sem número (nome de usuário @'.$contact->username.')' : 'Sem número')],
                isset($origin['account']) ? ['Conta', SiteChatChannel::ACCOUNT_LABELS[$origin['account']]] : null,
                isset($origin['phone']) ? ['Telefone', Phone::formatE164($origin['phone'])] : null,
                isset($origin['page']) ? ['Página', ($app ? 'App: ' : '').$origin['page']] : null,
                $user ? ['Usuário', $user->name.' · '.$user->email.match ($contact?->userLink) {
                    'VERIFIED' => '',
                    'APP' => ' (logado no app)',
                    default => ' (pelo celular, identidade não confirmada)',
                }] : null,
                $tenants ? ['Escritórios', implode(', ', $tenants)] : null,
                $m && $m->body ? ['Mensagem', mb_strimwidth((string) $m->body, 0, 500, '…')] : null,
            ]));
            $who = MailTemplates::escapeHtml($title);
            $via = $site ? SiteChatChannel::via($c) : 'pelo WhatsApp';
            [$headline, $lead] = match ($reason) {
                'handoff' => ['Pedido para falar com a equipe', "<p>{$who} pediu para falar com a equipe do suporte do Orvya {$via}.</p>"],
                'request' => ['Pedido registrado pelo assistente', "<p>{$who} registrou um pedido pelo assistente de IA do Atendimento. O tipo e o protocolo estão no histórico da conversa; quem executa é a equipe.</p>"],
                'ai_failed' => ['O assistente não conseguiu responder', "<p>{$who} escreveu e o assistente de IA não conseguiu responder: a mensagem ficou para a equipe.</p>"],
                default => ['Nova mensagem no Atendimento', "<p>{$who} escreveu para o suporte do Orvya {$via}.</p>"],
            };
            $html = MailTemplates::mailTemplate('support.message', $headline, $lead.MailTemplates::mailDetails($rows)
                .($site
                    ? '<p>Responda pelo Atendimento do Super Admin. A resposta aparece para a pessoa no chat do '.($app ? 'app' : 'site').'; ela não recebe e-mail.</p>'
                    : '<p>Responda pelo Atendimento do Super Admin em até 24 horas da última mensagem da pessoa. Depois disso, a conversa só pode ser retomada com um modelo aprovado.</p>'),
                ['label' => 'Responder no Atendimento', 'url' => rtrim((string) config('orvya.app_url'), '/').'/superadmin/support?conversation='.$c->id]);
            foreach ($to as $email) {
                $this->mail->send(['to' => $email, 'subject' => 'Atendimento: '.match ($reason) {
                    'handoff' => 'pedido de '.$title,
                    'request' => 'pedido registrado por '.$title,
                    'ai_failed' => 'o assistente não respondeu '.$title,
                    default => 'mensagem de '.$title,
                }.($site ? ($app ? ' pelo app' : ' pelo site') : ''), 'template' => 'support.message', 'html' => $html]);
            }

            return true;
        } catch (Throwable $e) {
            Log::warning('Atendimento: aviso à equipe não enviado', ['conversation' => $c->id, 'error' => $e->getMessage()]);

            return false;
        }
    }

    /** Teto diário do assistente atingido: um aviso à equipe (quem chama garante um por dia). */
    public function assistantPaused(float $budget, float $spent): void
    {
        try {
            $html = MailTemplates::mailTemplate('support.message', 'Assistente de IA pausado até amanhã',
                '<p>O gasto estimado do assistente de IA do Atendimento chegou ao teto diário. Até o fim do dia (horário de Brasília), as novas mensagens ficam aguardando a equipe, que é avisada como sem o assistente.</p>'
                .MailTemplates::mailDetails([['Teto diário', 'US$ '.number_format($budget, 2, ',', '.')], ['Gasto estimado hoje', 'US$ '.number_format($spent, 2, ',', '.')]])
                .'<p>O teto fica em Super Admin › Atendimento › Assistente de IA.</p>',
                ['label' => 'Abrir o Atendimento', 'url' => rtrim((string) config('orvya.app_url'), '/').'/superadmin/support']);
            foreach (self::recipients() as $email) {
                $this->mail->send(['to' => $email, 'subject' => 'Atendimento: assistente de IA pausado (teto diário)', 'template' => 'support.message', 'html' => $html]);
            }
        } catch (Throwable $e) {
            Log::warning('Atendimento: aviso de teto do assistente não enviado', ['error' => $e->getMessage()]);
        }
    }
}
