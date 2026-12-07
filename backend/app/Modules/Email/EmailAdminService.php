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
use App\Models\EmailInbound;
use App\Models\EmailSuppression;
use App\Models\OutboundMessage;
use App\Models\SupportMessage;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Super Admin › Integrações › E-mail: conexão com a Mail API da Hostinger (token, caixa, webhook), entregabilidade dos
 * últimos 30 dias, endereços bloqueados e mensagens recebidas já classificadas.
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
        $inbound = EmailInbound::admin()->where('createdAt', '>=', $since)->selectRaw('kind, count(*) as c')->groupBy('kind')->pluck('c', 'kind')->map(static fn ($v) => (int) $v)->all();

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
                'inbound' => $inbound,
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

    /** @param array<string, mixed> $q */
    public function inbound(array $q): array
    {
        $paging = Pagination::adminPaging($q);
        $where = EmailInbound::admin();
        if (Js::truthy($q['kind'] ?? null)) {
            $where->whereIn('kind', explode(',', (string) $q['kind']));
        }
        $total = (clone $where)->count();
        $rows = $where->orderByDesc('createdAt')->offset($paging['skip'])->limit($paging['take'])
            ->get(['id', 'uid', 'fromEmail', 'fromName', 'subject', 'kind', 'bounceEmail', 'bounceStatus', 'bounceDetail', 'receivedAt', 'createdAt']);

        return ['data' => $rows->toArray(), 'page' => $paging['page'], 'pageSize' => $paging['pageSize'], 'total' => $total];
    }

    /** Nome do modelo para o painel (o id técnico quando não há nome). */
    public static function templateLabel(string $template): string
    {
        return [
            'alert.movement' => 'Andamentos', 'alert.task' => 'Tarefas', 'alert.calendar' => 'Agenda', 'alert.other' => 'Outros avisos',
            'alert.publication' => 'Publicações', 'alerts.dailyDigest' => 'Compromissos do dia', 'alerts.dailyReport' => 'Relatório do dia',
            'ops.alert' => 'Alertas de operação', 'support.message' => 'Atendimento (avisos à equipe)', 'signup-verification' => 'Código de cadastro',
            'login-code' => 'Código de acesso', 'password.reset' => 'Redefinição de senha', 'tenant.deleted' => 'Escritório excluído',
            'trial-expired' => 'Fim do período de teste', 'membership.invite' => 'Convite para o escritório', 'portal.invite' => 'Convite para o portal',
            'superadmin.invite' => 'Convite para o Super Admin', 'superadmin.change' => 'Alteração no Super Admin', 'invoice-resend' => 'Reenvio de fatura',
            'export.done' => 'Exportação concluída', 'smtp.test' => 'Teste de envio', 'user.email.changed' => 'Troca de e-mail', 'account.deleted' => 'Conta excluída',
            'account.deletion.requested' => 'Pedido de exclusão de conta', 'asaas.key.changed' => 'Chave do Asaas alterada', 'support.reply' => 'Atendimento por e-mail',
            'support.transcript' => 'Transcrição do chat', 'support.mention' => 'Menção no Atendimento',
        ][$template] ?? $template;
    }

    /** Pastas conhecidas da caixa, na ordem de um cliente de e-mail. */
    private const FOLDERS = ['INBOX' => 'Entrada', 'INBOX.Sent' => 'Enviados', 'INBOX.Junk' => 'Spam', 'INBOX.Trash' => 'Lixeira', 'INBOX.Drafts' => 'Rascunhos'];

    private function mailbox(): array
    {
        $client = $this->api->client();
        $mailbox = $this->api->mailboxId();
        if (! $client || ! $mailbox) {
            throw Errors::rule('MAIL_API_NOT_CONNECTED', 'Conecte a API de e-mail para ver a caixa.');
        }

        return [$client, $mailbox];
    }

    private static function folder(?string $folder): string
    {
        return is_string($folder) && array_key_exists($folder, self::FOLDERS) ? $folder : 'INBOX';
    }

    /**
     * Caixa de verdade (Mail API): pastas com contagens e uma página de mensagens, cada uma com a classificação do
     * Orvya (devolução, atendimento, automática) quando já foi lida pela sincronização.
     *
     * @param  array<string, mixed>  $q
     */
    public function mailboxPage(array $q): array
    {
        [$client, $mailbox] = $this->mailbox();
        $folder = self::folder($q['folder'] ?? null);
        $page = max(1, (int) ($q['page'] ?? 1));
        $perPage = min(50, max(10, (int) ($q['pageSize'] ?? 25)));
        $folders = [];
        foreach ($client->folders($mailbox) as $f) {
            $path = (string) ($f['path'] ?? '');
            if (array_key_exists($path, self::FOLDERS)) {
                $folders[$path] = ['path' => $path, 'label' => self::FOLDERS[$path], 'total' => (int) ($f['messageCount'] ?? 0), 'unread' => (int) ($f['unreadCount'] ?? 0)];
            }
        }
        $folders = array_values(array_filter(array_map(static fn ($k) => $folders[$k] ?? null, array_keys(self::FOLDERS))));
        $list = $client->page($mailbox, $folder, $page, $perPage);
        $ids = array_values(array_filter(array_map(static fn ($m) => is_string($m['messageId'] ?? null) ? $m['messageId'] : null, $list['data'])));
        $kinds = $ids ? EmailInbound::admin()->whereIn('messageId', $ids)->pluck('kind', 'messageId')->all() : [];
        $rows = array_map(static fn ($m) => [
            'uid' => (int) ($m['uid'] ?? 0),
            'date' => $m['date'] ?? null,
            'unseen' => (bool) ($m['unseen'] ?? false),
            'flagged' => in_array('\\Flagged', (array) ($m['flags'] ?? []), true),
            'subject' => $m['subject'] ?? null,
            'from' => is_array($m['from'] ?? null) ? ['name' => (string) ($m['from']['name'] ?? ''), 'address' => (string) ($m['from']['address'] ?? '')] : null,
            'to' => array_values(array_map(static fn ($a) => ['name' => (string) ($a['name'] ?? ''), 'address' => (string) ($a['address'] ?? '')], array_filter((array) ($m['to'] ?? []), 'is_array'))),
            'hasAttachments' => count(array_filter((array) ($m['attachments'] ?? []), static fn ($a) => is_array($a) && empty($a['inline']))) > 0,
            'kind' => is_string($m['messageId'] ?? null) ? ($kinds[$m['messageId']] ?? null) : null,
        ], $list['data']);

        return ['folder' => $folder, 'folders' => $folders, 'data' => $rows, 'page' => $page, 'pageSize' => $perPage, 'total' => $list['total']];
    }

    public const LIBRARY_KEY = 'email.library';

    /** Assinaturas e modelos da caixa (compartilhados pela equipe do Super Admin). @return array{signatures: list<array<string, mixed>>, templates: list<array<string, mixed>>} */
    public function library(): array
    {
        $v = app(SettingsService::class)->get(self::LIBRARY_KEY);
        $v = is_array($v) ? $v : [];
        $defaults = [
            'signatures' => [['id' => 'sig-orvya', 'name' => 'Equipe Orvya', 'html' => '<p>Atenciosamente,</p><p><strong>Equipe Orvya</strong><br>Software jurídico para escritórios de advocacia<br><a href="https://orvya.net">orvya.net</a> · suporte@orvya.net</p>', 'default' => true]],
            'templates' => [
                ['id' => 'tpl-boas-vindas', 'name' => 'Boas-vindas', 'subject' => 'Boas-vindas ao Orvya', 'html' => '<p>Olá, {{nome}}.</p><p>Que bom ter você no Orvya! Se precisar de ajuda para importar os processos ou configurar a agenda, é só responder este e-mail.</p>'],
                ['id' => 'tpl-retorno', 'name' => 'Retorno do atendimento', 'subject' => 'Sobre o seu atendimento', 'html' => '<p>Olá, {{nome}}.</p><p>Obrigado por entrar em contato. Verificamos a sua solicitação e </p>'],
                ['id' => 'tpl-cobranca', 'name' => 'Lembrete de pagamento', 'subject' => 'Lembrete: fatura do Orvya', 'html' => '<p>Olá, {{nome}}.</p><p>Passando para lembrar que a fatura do seu plano está em aberto. Se já pagou, desconsidere esta mensagem.</p>'],
            ],
        ];

        return ['signatures' => array_values((array) ($v['signatures'] ?? $defaults['signatures'])), 'templates' => array_values((array) ($v['templates'] ?? $defaults['templates']))];
    }

    /** @param array{signatures: list<array<string, mixed>>, templates: list<array<string, mixed>>} $input */
    public function saveLibrary(array $input): array
    {
        $clean = static fn (?string $html) => mb_substr((string) $html, 0, 50000);
        $signatures = [];
        $hasDefault = false;
        foreach ($input['signatures'] as $sig) {
            $default = ! $hasDefault && ! empty($sig['default']);
            $hasDefault = $hasDefault || $default;
            $signatures[] = ['id' => (string) ($sig['id'] ?: 'sig-'.bin2hex(random_bytes(5))), 'name' => mb_substr(trim((string) $sig['name']), 0, 80), 'html' => $clean($sig['html'] ?? ''), 'default' => $default];
        }
        $templates = array_map(static fn ($t) => ['id' => (string) ($t['id'] ?: 'tpl-'.bin2hex(random_bytes(5))), 'name' => mb_substr(trim((string) $t['name']), 0, 80), 'subject' => mb_substr(trim((string) ($t['subject'] ?? '')), 0, 250), 'html' => $clean($t['html'] ?? '')], $input['templates']);
        app(SettingsService::class)->set(self::LIBRARY_KEY, ['signatures' => $signatures, 'templates' => array_values($templates)], Ctx::get()->userId);
        $this->audit->log(['action' => 'email.library.update', 'entity' => 'GlobalSetting', 'entityId' => self::LIBRARY_KEY, 'tenantId' => null, 'after' => ['signatures' => count($signatures), 'templates' => count($templates)]]);

        return $this->library();
    }

    /**
     * Envia pela caixa conectada (novo, resposta ou encaminhamento). A cópia vai para Enviados pela própria Hostinger.
     * Endereços bloqueados por devolução permanente são recusados antes do envio.
     *
     * @param  array<string, mixed>  $input
     */
    public function sendMail(array $input): array
    {
        [$client, $mailbox] = $this->mailbox();
        $all = array_merge($input['to'] ?? [], $input['cc'] ?? [], $input['bcc'] ?? []);
        if ($all === []) {
            throw Errors::field('to', 'Informe ao menos um destinatário.');
        }
        foreach ($all as $email) {
            if (($row = Suppressions::activeFor($email)) && $row->reason === 'HARD_BOUNCE') {
                throw Errors::field('to', "O endereço $email não existe (devolução permanente). Libere em Integrações › E-mail › Bloqueados se ele foi corrigido.");
            }
        }
        $html = (string) ($input['html'] ?? '');
        $wrapped = '<div style="font-family:Inter,-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:14px;line-height:1.6;color:#2b2b2b">'.$html.'</div>';
        $attachments = array_map(static fn ($a) => array_filter(['filename' => (string) $a['filename'], 'content' => (string) $a['content'], 'contentType' => $a['contentType'] ?? null]), $input['attachments'] ?? []);
        $ref = ! empty($input['replyTo']) ? ['inReplyTo' => ['uid' => (int) $input['replyTo']['uid'], 'folder' => self::folder($input['replyTo']['folder'] ?? null)]] : (! empty($input['forwardOf']) ? ['forwardOf' => ['uid' => (int) $input['forwardOf']['uid'], 'folder' => self::folder($input['forwardOf']['folder'] ?? null)]] : []);
        try {
            $client->send($mailbox, array_filter([
                'to' => array_values($input['to'] ?? []) ?: null,
                'cc' => array_values($input['cc'] ?? []) ?: null,
                'bcc' => array_values($input['bcc'] ?? []) ?: null,
                'displayName' => (string) (($input['fromName'] ?? null) ?: $this->api->fromName()),
                'subject' => (string) ($input['subject'] ?? ''),
                'html' => $wrapped,
                'text' => MailTemplates::mailText($wrapped),
                'attachments' => $attachments ?: null,
            ], static fn ($v) => $v !== null) + $ref);
        } catch (MailApiTransportException $e) {
            throw new AppError($e->status >= 400 && $e->status < 500 ? 422 : 502, 'MAIL_SEND_FAILED', $e->getMessage());
        }
        $this->audit->log(['action' => 'email.mailbox.send', 'entity' => 'Mailbox', 'entityId' => $mailbox, 'tenantId' => null, 'after' => ['to' => $input['to'] ?? [], 'cc' => count($input['cc'] ?? []), 'bcc' => count($input['bcc'] ?? []), 'subject' => mb_substr((string) ($input['subject'] ?? ''), 0, 120), 'attachments' => count($attachments)]]);

        return ['ok' => true];
    }

    public const MAILBOX_ACTIONS = ['read', 'unread', 'flag', 'unflag', 'inbox', 'spam', 'trash', 'delete'];

    /**
     * Ação em várias mensagens da pasta. Mover para a Lixeira é o "excluir" comum; `delete` (excluir de vez) só vale
     * dentro da Lixeira, como num cliente de e-mail.
     *
     * @param  list<int>  $uids
     */
    public function mailboxAction(?string $folder, array $uids, string $action): array
    {
        [$client, $mailbox] = $this->mailbox();
        $folder = self::folder($folder);
        $uids = array_values(array_unique(array_filter(array_map('intval', $uids), static fn ($u) => $u > 0)));
        if ($uids === []) {
            throw Errors::rule('MAILBOX_NO_SELECTION', 'Selecione ao menos uma mensagem.');
        }
        match ($action) {
            'read' => $client->bulkFlags($mailbox, $folder, $uids, ['\\Seen']),
            'unread' => $client->bulkFlags($mailbox, $folder, $uids, [], ['\\Seen']),
            'flag' => $client->bulkFlags($mailbox, $folder, $uids, ['\\Flagged']),
            'unflag' => $client->bulkFlags($mailbox, $folder, $uids, [], ['\\Flagged']),
            'inbox' => $folder === 'INBOX' ? null : $client->bulkMove($mailbox, $folder, $uids, 'INBOX'),
            'spam' => $folder === 'INBOX.Junk' ? null : $client->bulkMove($mailbox, $folder, $uids, 'INBOX.Junk'),
            'trash' => $folder === 'INBOX.Trash' ? null : $client->bulkMove($mailbox, $folder, $uids, 'INBOX.Trash'),
            'delete' => $folder === 'INBOX.Trash' ? $client->bulkDelete($mailbox, $folder, $uids) : throw Errors::rule('MAILBOX_DELETE_TRASH_ONLY', 'Excluir de vez só vale na Lixeira. Mova para a Lixeira primeiro.'),
            default => throw Errors::rule('MAILBOX_ACTION', 'Ação inválida.'),
        };
        if (in_array($action, ['delete', 'trash', 'spam', 'inbox'], true)) {
            $this->audit->log(['action' => 'email.mailbox.'.$action, 'entity' => 'Mailbox', 'entityId' => $mailbox, 'tenantId' => null, 'after' => ['folder' => $folder, 'count' => count($uids)]]);
        }

        return ['ok' => true, 'count' => count($uids)];
    }

    /** Mensagem completa (cabeçalhos, corpo, anexos), marcada como lida ao abrir, como num cliente de e-mail. */
    public function mailboxMessage(int $uid, ?string $folder): array
    {
        [$client, $mailbox] = $this->mailbox();
        $folder = self::folder($folder);
        $m = $client->message($mailbox, $uid, $folder);
        $body = $client->text($mailbox, $uid, $folder);
        if (! empty($m['unseen'])) {
            try {
                $client->markSeen($mailbox, $uid, true, $folder);
            } catch (Throwable) {
                // Marcar como lida é só conveniência.
            }
        }
        $messageId = is_string($m['messageId'] ?? null) ? $m['messageId'] : null;
        $inbound = $messageId ? EmailInbound::admin()->where('messageId', $messageId)->first() : null;
        $conversationId = $messageId ? SupportMessage::admin()->where('wamid', 'mail:'.mb_substr($messageId, 0, 190))->value('conversationId') : null;
        $addr = static fn ($list) => array_values(array_map(static fn ($a) => ['name' => (string) ($a['name'] ?? ''), 'address' => (string) ($a['address'] ?? '')], array_filter((array) $list, 'is_array')));

        return [
            'uid' => $uid,
            'folder' => $folder,
            'date' => $m['date'] ?? null,
            'subject' => $m['subject'] ?? null,
            'from' => is_array($m['from'] ?? null) ? ['name' => (string) ($m['from']['name'] ?? ''), 'address' => (string) ($m['from']['address'] ?? '')] : null,
            'to' => $addr($m['to'] ?? []),
            'cc' => $addr($m['cc'] ?? []),
            'replyTo' => $addr($m['replyTo'] ?? []),
            'attachments' => array_values(array_map(static fn ($a) => ['id' => (string) $a['id'], 'filename' => $a['filename'] ?? null, 'contentType' => (string) ($a['contentType'] ?? ''), 'size' => (int) ($a['sizeBytes'] ?? 0)], array_filter((array) ($m['attachments'] ?? []), static fn ($a) => is_array($a) && isset($a['id']) && empty($a['inline'])))),
            'text' => $body['text'],
            'html' => $body['html'],
            'kind' => $inbound?->kind,
            'bounce' => $inbound && $inbound->kind === 'BOUNCE' ? ['email' => $inbound->bounceEmail, 'status' => $inbound->bounceStatus, 'detail' => $inbound->bounceDetail] : null,
            'conversationId' => $conversationId,
        ];
    }

    /** @return array{body: string, type: string, filename: string} */
    public function mailboxAttachment(int $uid, string $attachmentId, ?string $folder): array
    {
        [$client, $mailbox] = $this->mailbox();
        $folder = self::folder($folder);
        $m = $client->message($mailbox, $uid, $folder);
        $meta = collect((array) ($m['attachments'] ?? []))->first(static fn ($a) => is_array($a) && ($a['id'] ?? null) === $attachmentId);
        if (! $meta) {
            throw Errors::notFound('Anexo não encontrado.');
        }
        $file = $client->attachment($mailbox, $uid, $attachmentId, $folder);

        return $file + ['filename' => (string) ($meta['filename'] ?? 'anexo')];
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
