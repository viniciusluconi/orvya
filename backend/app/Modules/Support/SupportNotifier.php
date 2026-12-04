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
use App\Modules\Support\Inbox\WebsiteChannel;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Aviso à equipe por e-mail (modelo `support.message`, categoria "Operação da plataforma"): quem escreveu, o usuário e
 * os escritórios ligados, a mensagem e o botão "Responder no Atendimento". Vai para quem está ativo, tem a área
 * Clientes e a permissão de responder. No máximo um e-mail por conversa a cada GROUP_MINUTES enquanto ninguém da equipe
 * responde (a resposta da equipe recomeça a contagem).
 */
class SupportNotifier
{
    public const GROUP_MINUTES = 30;

    public function __construct(private MailService $mail) {}

    /** @return list<string> e-mails de quem pode responder no Atendimento */
    public static function recipients(): array
    {
        return array_values(array_unique(array_filter(array_map(static fn (User $u) => (string) $u->email, self::team()))));
    }

    /** @return list<string> ids de quem pode responder no Atendimento (destinatários do push no app do iPhone) */
    public static function recipientIds(): array
    {
        return array_values(array_map(static fn (User $u) => (string) $u->id, self::team()));
    }

    /** @return list<User> ativos, com a área Clientes e a permissão de responder (também os que podem ser @mencionados nas notas) */
    public static function team(): array
    {
        $primary = InstallationState::admin()->where('id', 1)->value('firstSuperAdminId');
        $users = User::admin()->whereIn('platformRole', ['SUPER_ADMIN', 'SUPPORT'])->where('isActive', true)->orderBy('name')->get(['id', 'name', 'email', 'platformRole', 'platformAreas']);
        $out = [];
        foreach ($users as $u) {
            $access = ['platformAreas' => (array) ($u->platformAreas ?? []), 'isPrimarySuperAdmin' => $primary === $u->id];
            if (Permissions::hasPlatformPermission($u->platformRole, 'platform.support.reply', $access)) {
                $out[] = $u;
            }
        }

        return $out;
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
            $website = $c->channel === WebsiteChannel::KEY ? WebsiteChannel::inbox($c) : null;
            $via = $website ? 'pelo widget "'.MailTemplates::escapeHtml($website->name).'"' : 'pelo WhatsApp';
            $tenants = $user ? Membership::admin()->where('userId', $user->id)->where('status', 'ACTIVE')->with('tenant:id,name')->get()
                ->map(static fn ($ms) => ($ms->tenant?->name ?? '').($ms->isCustomerPortal ? ' (cliente do portal)' : ''))->filter()->unique()->values()->all() : [];
            $rows = array_values(array_filter([
                ['Quem escreveu', $title],
                $website ? ['Caixa de entrada', $website->name] : null,
                $website && $contact?->email ? ['E-mail', $contact->email] : null,
                ! $website || $contact?->phone ? ['Celular', $contact?->phone ? Phone::formatE164($contact->phone) : ($contact?->username ? 'Sem número (nome de usuário @'.$contact->username.')' : 'Sem número')] : null,
                $user ? ['Usuário', $user->name.' · '.$user->email.($contact?->userLink === 'VERIFIED' ? '' : ' (pelo celular, identidade não confirmada)')] : null,
                $tenants ? ['Escritórios', implode(', ', $tenants)] : null,
                $m && $m->body ? ['Mensagem', mb_strimwidth((string) $m->body, 0, 500, '…')] : null,
            ]));
            $who = MailTemplates::escapeHtml($title);
            [$headline, $lead] = $reason === 'handoff'
                ? ['Pedido para falar com a equipe', "<p>{$who} pediu para falar com a equipe do suporte do Orvya {$via}.</p>"]
                : ['Nova mensagem no Atendimento', "<p>{$who} escreveu para o suporte do Orvya {$via}.</p>"];
            $html = MailTemplates::mailTemplate('support.message', $headline, $lead.MailTemplates::mailDetails($rows)
                .($website ? '<p>Responda pelo Atendimento do Super Admin: a resposta aparece no widget enquanto a pessoa estiver na página.</p>' : '<p>Responda pelo Atendimento do Super Admin em até 24 horas da última mensagem da pessoa. Depois disso, a conversa só pode ser retomada com um modelo aprovado.</p>'),
                ['label' => 'Responder no Atendimento', 'url' => rtrim((string) config('orvya.app_url'), '/').'/superadmin/support?conversation='.$c->id]);
            foreach ($to as $email) {
                $this->mail->send(['to' => $email, 'subject' => 'Atendimento: '.($reason === 'handoff' ? 'pedido de ' : 'mensagem de ').$title, 'template' => 'support.message', 'html' => $html]);
            }

            return true;
        } catch (Throwable $e) {
            Log::warning('Atendimento: aviso à equipe não enviado', ['conversation' => $c->id, 'error' => $e->getMessage()]);

            return false;
        }
    }
}
