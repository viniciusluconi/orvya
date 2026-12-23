<?php

namespace App\Modules\Email;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\SettingsService;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\EmailSuppression;
use App\Models\OutboundMessage;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Super Admin › Integrações › E-mail: conexão com a Mail API da Hostinger (token, caixa, webhook), entregabilidade dos
 * últimos 30 dias e endereços bloqueados.
 */
final class EmailAdminService
{
    public const WEBHOOK_PATH = '/api/v1/webhooks/hostinger-mail';

    public function __construct(private MailApiSettings $api, private MailService $mail, private AuditService $audit, private InboxSync $inbox) {}

    /** @return array<string, mixed> */
    public function overview(): array
    {
        $raw = $this->api->raw();
        $since = Carbon::now()->subDays(30);
        $byStatus = OutboundMessage::admin()->where('channel', 'EMAIL')->where('createdAt', '>=', $since)
            ->selectRaw('status, count(*) as c')->groupBy('status')->pluck('c', 'status')->map(static fn ($v) => (int) $v)->all();
        $byTemplate = OutboundMessage::admin()->where('channel', 'EMAIL')->where('createdAt', '>=', $since)
            ->selectRaw('template, count(*) as c, sum(case when status = \'BOUNCED\' then 1 else 0 end) as b')->groupBy('template')->orderByDesc('c')->limit(12)->get()
            ->map(static fn ($r) => ['template' => $r->template, 'label' => self::templateLabel((string) $r->template), 'count' => (int) $r->c, 'bounced' => (int) $r->b])->values()->all();
        $daily = OutboundMessage::admin()->where('channel', 'EMAIL')->where('createdAt', '>=', Carbon::now()->subDays(14)->startOfDay())
            ->selectRaw("to_char(date_trunc('day', \"createdAt\" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM-DD') as d, count(*) as c, sum(case when status = 'BOUNCED' then 1 else 0 end) as b, sum(case when status = 'FAILED' then 1 else 0 end) as f")
            ->groupBy('d')->orderBy('d')->get()->map(static fn ($r) => ['day' => $r->d, 'count' => (int) $r->c, 'bounced' => (int) $r->b, 'failed' => (int) $r->f])->values()->all();
        $delivered = ($byStatus['SENT'] ?? 0) + ($byStatus['BOUNCED'] ?? 0);

        return [
            'api' => [
                'connected' => $this->api->connected(),
                'enabled' => $this->api->sendingEnabled(),
                'address' => $this->api->address(),
                'mailboxId' => $this->api->mailboxId(),
                'fromName' => $this->api->fromName(),
                'tokenSet' => $this->api->token() !== null,
                'webhook' => ! empty($raw['webhookId']) ? ['id' => $raw['webhookId'], 'url' => self::webhookUrl(), 'createdAt' => $raw['webhookCreatedAt'] ?? null] : null,
                'connectedAt' => $raw['connectedAt'] ?? null,
                'lastTest' => $raw['lastTest'] ?? null,
            ],
            'smtpConfigured' => $this->mail->smtpSettings() !== null,
            'transport' => $this->api->sendingEnabled() ? 'api' : ($this->mail->smtpSettings() ? 'smtp' : null),
            'inbox' => $this->api->inbox(),
            'stats' => [
                'byStatus' => $byStatus,
                'total' => array_sum($byStatus),
                'bounceRate' => $delivered > 0 ? round(($byStatus['BOUNCED'] ?? 0) / $delivered * 100, 2) : 0.0,
                'byTemplate' => $byTemplate,
                'daily' => $daily,
                'suppressed' => EmailSuppression::admin()->where('active', true)->count(),
            ],
        ];
    }

    /** @param array{token?: string|null, mailboxId?: string|null, fromName?: string|null, enabled?: bool|null} $input */
    public function saveApi(array $input): array
    {
        $token = Js::truthy($input['token'] ?? null) ? trim((string) $input['token']) : $this->api->token();
        if (! $token) {
            throw Errors::field('token', 'Informe o token da API de e-mail (hPanel › E-mails › Agentic mail › API).');
        }
        $me = (new HostingerMailClient($token))->me();
        if ($me['mailboxes'] === []) {
            throw Errors::field('token', 'O token não dá acesso a nenhuma caixa. Gere outro escolhendo a caixa que vai enviar.');
        }
        $wanted = Js::truthy($input['mailboxId'] ?? null) ? (string) $input['mailboxId'] : $this->api->mailboxId();
        $mailbox = collect($me['mailboxes'])->firstWhere('resourceId', $wanted) ?? $me['mailboxes'][0];
        $before = ['address' => $this->api->address(), 'enabled' => $this->api->sendingEnabled()];
        $changes = [
            'mailboxId' => $mailbox['resourceId'], 'address' => $mailbox['address'], 'orderId' => $me['orderResourceId'],
            'fromName' => Js::truthy($input['fromName'] ?? null) ? mb_substr(trim((string) $input['fromName']), 0, 100) : $this->api->fromName(),
            'enabled' => (bool) ($input['enabled'] ?? $this->api->sendingEnabled()),
            'connectedAt' => $this->api->raw()['connectedAt'] ?? Carbon::now()->toIso8601String(),
        ];
        if (Js::truthy($input['token'] ?? null)) {
            $changes['tokenEnc'] = $this->api->enc($token);
        }
        if (($this->api->raw()['mailboxId'] ?? null) !== $mailbox['resourceId']) {
            // Outra caixa: o webhook e a leitura começam de novo nela.
            $changes['webhookId'] = null;
            $changes['webhookSecretEnc'] = null;
            app(SettingsService::class)->remove(MailApiSettings::INBOX_KEY);
        }
        $this->api->update($changes, Ctx::get()->userId);
        if (empty($this->api->raw()['webhookId'])) {
            try {
                $this->ensureWebhook();
            } catch (Throwable) {
                // A conexão vale sem o webhook: a leitura de 10 em 10 minutos cobre as devoluções.
            }
        }
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => MailApiSettings::KEY, 'tenantId' => null, 'before' => $before, 'after' => ['address' => $mailbox['address'], 'enabled' => $changes['enabled'], 'token' => Js::truthy($input['token'] ?? null) ? '[REDACTED]' : 'mantido']]);

        return $this->overview();
    }

    public function disconnect(): array
    {
        $client = $this->api->client();
        $mailbox = $this->api->mailboxId();
        $webhook = $this->api->raw()['webhookId'] ?? null;
        if ($client && $mailbox && is_string($webhook)) {
            try {
                $client->deleteWebhook($mailbox, $webhook);
            } catch (Throwable) {
                // Webhook já removido na Hostinger.
            }
        }
        $this->api->clear();
        $this->audit->log(['action' => 'integration.update', 'entity' => 'GlobalSetting', 'entityId' => MailApiSettings::KEY, 'tenantId' => null, 'before' => ['connected' => true], 'after' => ['connected' => false]]);

        return $this->overview();
    }

    /** Cria (ou recria) o webhook de mensagem recebida apontando para esta instalação. */
    public function ensureWebhook(): array
    {
        $client = $this->api->client();
        $mailbox = $this->api->mailboxId();
        if (! $client || ! $mailbox) {
            throw Errors::rule('MAIL_API_NOT_CONNECTED', 'Conecte a API de e-mail antes de criar o webhook.');
        }
        $url = self::webhookUrl();
        foreach ($client->listWebhooks($mailbox) as $hook) {
            if (($hook['url'] ?? null) === $url && isset($hook['id'])) {
                $client->deleteWebhook($mailbox, (string) $hook['id']);
            }
        }
        $hook = $client->createWebhook($mailbox, $url, 'Orvya');
        $secret = $hook['secret'] ?? null;
        if (! isset($hook['id']) || ! is_string($secret) || $secret === '') {
            throw new AppError(502, 'MAIL_API_ERROR', 'A Hostinger não devolveu o segredo do webhook.');
        }
        $this->api->update(['webhookId' => (string) $hook['id'], 'webhookSecretEnc' => $this->api->enc($secret), 'webhookCreatedAt' => Carbon::now()->toIso8601String()]);

        return $this->overview();
    }

    /** Envia um e-mail de teste pela API (com o envio ligado ou não). */
    public function testApi(string $to): array
    {
        if (! $this->api->connected()) {
            return ['ok' => false, 'error' => 'API de e-mail não conectada.', 'code' => 'MAIL_API_NOT_CONNECTED'];
        }
        try {
            $this->mail->deliver(['to' => $to, 'subject' => 'Teste de e-mail — Orvya', 'html' => MailTemplates::mailTemplate('smtp.test', 'Envio de teste concluído', '<p>O Orvya conseguiu enviar esta mensagem pela API de e-mail da Hostinger.</p><p>Este é um envio de teste. Nenhuma ação é necessária.</p>'), 'template' => 'smtp.test'], ['transport' => 'api']);
            $this->api->update(['lastTest' => ['ok' => true, 'at' => Carbon::now()->toIso8601String()]]);

            return ['ok' => true];
        } catch (Throwable $e) {
            $this->api->update(['lastTest' => ['ok' => false, 'at' => Carbon::now()->toIso8601String(), 'error' => mb_substr($e->getMessage(), 0, 500)]]);

            return ['ok' => false, 'error' => $e->getMessage(), 'code' => 'MAIL_API_ERROR'];
        }
    }

    /** @return array<string, mixed> */
    public function syncInbox(): array
    {
        return $this->inbox->run();
    }

    /** @param array<string, mixed> $q */
    public function suppressions(array $q): array
    {
        $paging = Pagination::adminPaging($q);
        $where = EmailSuppression::admin();
        if (($q['status'] ?? '') === 'active') {
            $where->where('active', true);
        } elseif (($q['status'] ?? '') === 'inactive') {
            $where->where('active', false);
        }
        $term = isset($q['q']) ? Js::trim((string) $q['q']) : '';
        if ($term !== '') {
            $where->where('email', 'ilike', '%'.Db::likeEscape(mb_strtolower($term)).'%');
        }
        $total = (clone $where)->count();
        $rows = $where->orderByDesc('active')->orderByDesc('lastEventAt')->offset($paging['skip'])->limit($paging['take'])->get();

        return ['data' => $rows->map(static fn (EmailSuppression $r) => $r->only(['id', 'email', 'reason', 'detail', 'bounceCount', 'lastEventAt', 'suppressedUntil', 'active', 'createdAt']))->values()->all(), 'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $total];
    }

    public function block(string $email, ?string $detail): array
    {
        $row = Suppressions::block($email, $detail);
        $this->audit->log(['action' => 'email.suppression.block', 'entity' => 'EmailSuppression', 'entityId' => $row->id, 'tenantId' => null, 'after' => ['email' => $row->email]]);

        return $row->only(['id', 'email', 'reason', 'active']);
    }

    public function release(string $id): array
    {
        $row = EmailSuppression::admin()->where('id', $id)->first();
        if (! $row) {
            throw Errors::notFound('Endereço não encontrado.');
        }
        Suppressions::release($row->email);
        $this->audit->log(['action' => 'email.suppression.release', 'entity' => 'EmailSuppression', 'entityId' => $row->id, 'tenantId' => null, 'before' => ['email' => $row->email, 'reason' => $row->reason]]);

        return ['ok' => true];
    }

    /** Nome do modelo para o painel (o id técnico quando não há nome). */
    public static function templateLabel(string $template): string
    {
        return [
            'alert.movement' => 'Andamentos', 'alert.task' => 'Tarefas', 'alert.calendar' => 'Agenda', 'alert.other' => 'Outros avisos',
            'alert.publication' => 'Publicações', 'alerts.dailyDigest' => 'Compromissos do dia', 'alerts.dailyReport' => 'Relatório do dia',
            'contact.notification' => 'Avisos ao cliente',
            'ops.alert' => 'Alertas de operação', 'signup-verification' => 'Código de cadastro',
            'login-code' => 'Código de acesso', 'support.verification' => 'Código do atendimento', 'password.reset' => 'Redefinição de senha', 'tenant.deleted' => 'Escritório excluído',
            'trial-expired' => 'Fim do período de teste', 'membership.invite' => 'Convite para o escritório', 'portal.invite' => 'Convite para o portal',
            'superadmin.invite' => 'Convite para o Super Admin', 'superadmin.change' => 'Alteração no Super Admin', 'cli.alert' => 'Acesso à CLI do servidor', 'invoice-resend' => 'Reenvio de fatura',
            'export.done' => 'Exportação concluída', 'smtp.test' => 'Teste de envio', 'user.email.changed' => 'Troca de e-mail', 'account.deleted' => 'Conta excluída',
            'account.deletion.requested' => 'Pedido de exclusão de conta', 'asaas.key.changed' => 'Chave do Asaas alterada',
        ][$template] ?? $template;
    }

    public static function webhookUrl(): string
    {
        return rtrim((string) config('app.url'), '/').self::WEBHOOK_PATH;
    }

    /** Situação do e-mail do próprio usuário (aviso no perfil quando os e-mails estão voltando). @return array<string, mixed> */
    public static function selfStatus(string $email): array
    {
        $row = Suppressions::activeFor($email);

        return $row ? ['blocked' => true, 'reason' => $row->reason, 'detail' => $row->detail, 'since' => $row->lastEventAt?->toIso8601String()] : ['blocked' => false];
    }
}
