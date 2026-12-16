<?php

namespace App\Core\Services;

use App\Core\Context\MemberCtx;
use App\Core\Jobs\JobsService;
use App\Core\Shared\NotificationPrefs;
use App\Core\Shared\Permissions;
use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Document;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\TeamMember;
use App\Models\UserPreference;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Contacts\ContactNotifications;
use App\Modules\Email\MailApiSettings;
use App\Modules\Email\MailApiTransportException;
use App\Modules\Email\Suppressions;
use App\Modules\Email\Unsubscribe;
use App\Modules\Messages\MessagesService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use RuntimeException;
use Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport;
use Symfony\Component\Mime\Address;
use Symfony\Component\Mime\Email;
use Throwable;

/** E-mails transacionais: registro em OutboundMessage, envio por fila e varredura de recuperação. */
class MailService
{
    public const MAX_MAIL_ATTEMPTS = 5;

    private const MAIL_LEASE_MS = 10 * 60_000;

    private const SMTP_DEADLINE_SECONDS = 10;

    public function __construct(private SettingsService $settings, private JobsService $jobs) {}

    /** Registra os handlers de fila; chamado pelo provider do núcleo. */
    public function registerJobs(): void
    {
        $this->jobs->register('mail.send', fn (array $data) => $this->deliver($data));
        $this->jobs->cron('mail.sweep', '*/5 * * * *', fn () => $this->sweep());
    }

    public static function outboundMailId(string $dedupeKey): string
    {
        return 'mail_'.hash('sha256', $dedupeKey);
    }

    /** @return array<string, mixed>|null */
    public function smtpSettings(): ?array
    {
        $smtp = (array) config('orvya.smtp');
        if (! empty($smtp['host'])) {
            $port = $smtp['port'];
            $from = preg_match('/^(.*)<(.+)>$/', (string) $smtp['from'], $m) ? [trim($m[1]), trim($m[2])] : ['Orvya', (string) $smtp['from']];

            return [
                'host' => $smtp['host'], 'port' => $port ?? 587,
                'security' => $port === 465 ? 'TLS' : ($port === 1025 ? 'NONE' : 'STARTTLS'),
                'user' => $smtp['user'], 'password' => $smtp['pass'],
                'fromName' => $from[0], 'fromEmail' => $from[1], 'source' => 'env',
            ];
        }
        $s = $this->settings->get('mail.smtp');
        if (! is_array($s) || empty($s['host'])) {
            return null;
        }

        return array_merge($s, ['password' => ! empty($s['passwordEnc']) ? $this->settings->dec($s['passwordEnc']) : null, 'source' => 'settings']);
    }

    /** Enfileira um e-mail (registrado em OutboundMessage). @param array<string, mixed> $msg */
    public function send(array $msg): void
    {
        $this->enqueuePersisted($this->persist($msg));
    }

    /**
     * Só banco: pode participar do mesmo commit que o evento de domínio.
     *
     * `contactNotificationId` e `unsubscribeUrl`: aviso ao cliente do escritório (aba Notificações do contato), conferido de
     * novo no envio e com o descadastro em um clique dele.
     *
     * `contactMessageId`: mensagem do escritório ao cliente (ficha do contato ou do processo), conferida de novo no envio
     * (cliente descadastrado ou contato na lixeira não recebe), com o descadastro dele e a resposta para o escritório.
     *
     * @param  array{to: string, subject: string, html: string, text?: string, template?: string, tenantId?: string|null, authorization?: array{userId: string, prefKey?: string|null, matterId?: string, activityId?: string}, contactNotificationId?: string, contactMessageId?: string, unsubscribeUrl?: string, replyTo?: string|null}  $msg
     */
    public function persist(array $msg, string $connection = 'admin', ?string $dedupeKey = null): OutboundMessage
    {
        $payload = ['html' => $msg['html'], 'text' => $msg['text'] ?? MailTemplates::mailText($msg['html'])];
        if (! empty($msg['authorization'])) {
            $payload['authorization'] = $msg['authorization'];
        }
        foreach (['contactNotificationId', 'contactMessageId', 'unsubscribeUrl', 'replyTo'] as $key) {
            if (! empty($msg[$key]) && is_string($msg[$key])) {
                $payload[$key] = $msg[$key];
            }
        }
        $data = [
            'tenantId' => $msg['tenantId'] ?? null, 'channel' => 'EMAIL', 'to' => $msg['to'], 'template' => $msg['template'] ?? 'generic',
            'subject' => $msg['subject'], 'payload' => $payload, 'status' => 'QUEUED',
        ];
        if ($dedupeKey) {
            return OutboundMessage::upsertOne(['id' => self::outboundMailId($dedupeKey)], $data, [], $connection);
        }

        return OutboundMessage::on($connection)->create($data);
    }

    /** Chamar somente após o commit; a varredura também encontra registros ainda sem job. */
    public function enqueuePersisted(OutboundMessage $out): void
    {
        if ($out->status === 'SENT') {
            return;
        }
        try {
            $this->enqueue($out->id, (int) $out->attempts, $out->tenantId);
        } catch (Throwable $e) {
            Log::warning("E-mail {$out->id} persistido; fila indisponível: ".$e->getMessage());
        }
    }

    private function enqueue(string $id, int $attempts, ?string $tenantId): void
    {
        $this->jobs->enqueue('mail.send', array_filter(['outboundId' => $id, '__tenantId' => $tenantId], static fn ($v) => $v !== null), [
            'jobId' => "mail-$id-$attempts", 'attempts' => self::MAX_MAIL_ATTEMPTS, 'backoff' => ['type' => 'exponential', 'delay' => 30000],
            // A linha é a fonte de verdade: um job retido bloquearia o jobId e o reenvio da varredura.
            'removeOnComplete' => true, 'removeOnFail' => true,
        ]);
    }

    /** Reconstitui jobs perdidos sem depender de o payload ainda existir no Redis. @return array{queued: int} */
    public function sweep(): array
    {
        $now = Carbon::now();
        $cursor = null;
        $queued = 0;
        for (; ;) {
            $rows = OutboundMessage::admin()->where('channel', 'EMAIL')
                ->when($cursor, fn ($q) => $q->where(fn ($w) => $w->where('createdAt', '>', $cursor['createdAt'])->orWhere(fn ($e) => $e->where('createdAt', $cursor['createdAt'])->where('id', '>', $cursor['id']))))
                ->where(function ($q) use ($now) {
                    $q->where(fn ($w) => $w->where('status', 'QUEUED')->where('createdAt', '<', $now->copy()->subMinutes(2))->where('attempts', '<', self::MAX_MAIL_ATTEMPTS))
                        ->orWhere(fn ($w) => $w->where('status', 'FAILED')->where('attempts', '<', self::MAX_MAIL_ATTEMPTS)->where(fn ($t) => $t->whereNull('lastAttemptAt')->orWhere('lastAttemptAt', '<', $now->copy()->subSeconds(30))))
                        ->orWhere(fn ($w) => $w->where('status', 'SENDING')->where('lastAttemptAt', '<', $now->copy()->subMilliseconds(self::MAIL_LEASE_MS)));
                })
                ->orderBy('createdAt')->orderBy('id')->limit(200)->get();
            if ($rows->isEmpty()) {
                break;
            }
            $last = $rows->last();
            $cursor = ['createdAt' => $last->createdAt, 'id' => $last->id];
            foreach ($rows as $row) {
                if ($row->attempts >= self::MAX_MAIL_ATTEMPTS) {
                    OutboundMessage::admin()->where('id', $row->id)->where('status', $row->status)->where('attempts', $row->attempts)->where('lastAttemptAt', $row->lastAttemptAt)
                        ->update(['status' => 'FAILED', 'error' => 'Envio interrompido; limite de tentativas atingido.']);

                    continue;
                }
                if ($row->status === 'FAILED' && $row->lastAttemptAt && $row->lastAttemptAt->copy()->addMilliseconds(30000 * 2 ** max(0, $row->attempts - 1))->gt($now)) {
                    continue;
                }
                try {
                    $this->enqueue($row->id, (int) $row->attempts, $row->tenantId);
                    $queued++;
                } catch (Throwable $e) {
                    Log::warning("E-mail {$row->id} aguarda fila: ".$e->getMessage());
                }
            }
            if ($rows->count() < 200) {
                break;
            }
        }

        return ['queued' => $queued];
    }

    private function transport(array $s): EsmtpTransport
    {
        $transport = new EsmtpTransport($s['host'], (int) $s['port'], $s['security'] === 'TLS');
        if ($s['security'] === 'NONE') {
            $transport->setAutoTls(false);
        } elseif ($s['security'] === 'STARTTLS') {
            $transport->setRequireTls(true);
        }
        if (! empty($s['user'])) {
            $transport->setUsername($s['user']);
            $transport->setPassword((string) ($s['password'] ?? ''));
        }
        $stream = $transport->getStream();
        if (method_exists($stream, 'setTimeout')) {
            $stream->setTimeout(self::SMTP_DEADLINE_SECONDS);
        }

        return $transport;
    }

    /**
     * Envio síncrono (usado pelo teste de SMTP e pelo worker).
     *
     * @param  array<string, mixed>  $msg
     * @param  array<string, mixed>|null  $override
     */
    public function deliver(array $msg, ?array $override = null): void
    {
        $owned = null;
        $contentMissing = false;
        $delivered = false;
        $authorization = null;
        $contactNotice = null;
        $contactUnsubscribe = null;
        $contactMessage = null;
        if (! empty($msg['outboundId'])) {
            $now = Carbon::now();
            $claim = OutboundMessage::admin()->where('id', $msg['outboundId'])->where('channel', 'EMAIL')->where('attempts', '<', self::MAX_MAIL_ATTEMPTS)
                ->where(fn ($q) => $q->whereIn('status', ['QUEUED', 'FAILED'])->orWhere(fn ($w) => $w->where('status', 'SENDING')->where('lastAttemptAt', '<', $now->copy()->subMilliseconds(self::MAIL_LEASE_MS))))
                ->update(['status' => 'SENDING', 'attempts' => DB::raw('"attempts" + 1'), 'lastAttemptAt' => $now]);
            if (! $claim) {
                return;
            }
            $row = OutboundMessage::admin()->findOrFail($msg['outboundId']);
            $owned = ['id' => $row->id, 'status' => 'SENDING', 'attempts' => $row->attempts, 'lastAttemptAt' => $now];
            $payload = is_array($row->payload) ? $row->payload : [];
            if (! empty($payload['authorization'])) {
                $authorization = ['row' => $row, 'authorization' => $payload['authorization']];
            }
            if (is_string($payload['contactNotificationId'] ?? null)) {
                $contactNotice = $payload['contactNotificationId'];
                $contactUnsubscribe = is_string($payload['unsubscribeUrl'] ?? null) ? $payload['unsubscribeUrl'] : null;
            }
            if (is_string($payload['contactMessageId'] ?? null)) {
                $contactMessage = $payload['contactMessageId'];
                $contactUnsubscribe = is_string($payload['unsubscribeUrl'] ?? null) ? $payload['unsubscribeUrl'] : null;
            }
            // Jobs anteriores à migração ainda podem carregar o HTML omitido do registro antigo.
            $html = ($payload['html'] ?? null) === '[html omitido]' ? ($msg['html'] ?? null) : ($payload['html'] ?? null);
            $contentMissing = ! is_string($html);
            $msg = ['to' => $row->to, 'subject' => $row->subject ?? '', 'html' => $html ?? '', 'text' => $payload['text'] ?? ($msg['text'] ?? null), 'outboundId' => $row->id];
            if (is_string($payload['replyTo'] ?? null)) {
                $msg['replyTo'] = $payload['replyTo'];
            }
        }
        $update = fn (array $data) => OutboundMessage::admin()->where('id', $owned['id'])->where('status', $owned['status'])->where('attempts', $owned['attempts'])->where('lastAttemptAt', $owned['lastAttemptAt'])->update($data);
        try {
            if ($authorization && ! $this->authorizedRecipient($authorization['row'], $authorization['authorization'])) {
                $update(['status' => 'CANCELED', 'error' => 'Destinatário sem acesso ou com envio por e-mail desativado.']);

                return;
            }
            // Aviso ao cliente do escritório: o cadastro pode ter sido removido ou descadastrado depois de entrar na fila.
            if ($contactNotice !== null && ! ContactNotifications::stillActive($contactNotice)) {
                $update(['status' => 'CANCELED', 'error' => 'Aviso ao cliente removido ou descadastrado.']);

                return;
            }
            if ($contactMessage !== null && ! MessagesService::stillAllowed($contactMessage)) {
                $update(['status' => 'CANCELED', 'error' => 'Cliente descadastrado ou contato removido.']);

                return;
            }
            if ($contentMissing) {
                throw new RuntimeException('Conteúdo do e-mail indisponível para recuperação.');
            }
            $suppressed = $owned ? Suppressions::blocking((string) $msg['to'], (string) ($row->template ?? '')) : null;
            if ($suppressed) {
                $update(['status' => 'CANCELED', 'error' => 'Endereço bloqueado ('.self::suppressionLabel($suppressed->reason).'): '.mb_substr((string) $suppressed->detail, 0, 300)]);

                return;
            }
            // Link de descadastro do rodapé: o aviso com chave de preferência ganha o link assinado; o aviso ao cliente, o
            // do cadastro dele; os demais, as preferências.
            $prefKey = $authorization['authorization']['prefKey'] ?? null;
            $unsubscribe = is_string($prefKey) && $prefKey !== '' ? Unsubscribe::url((string) $authorization['authorization']['userId'], $prefKey) : $contactUnsubscribe;
            $msg['html'] = str_replace(Unsubscribe::PLACEHOLDER, htmlspecialchars($unsubscribe ?? Unsubscribe::preferencesUrl(), ENT_QUOTES), (string) $msg['html']);
            if (isset($msg['text']) && is_string($msg['text'])) {
                $msg['text'] = str_replace(Unsubscribe::PLACEHOLDER, $unsubscribe ?? Unsubscribe::preferencesUrl(), $msg['text']);
            }
            $api = app(MailApiSettings::class);
            $useApi = $override === null ? $api->sendingEnabled() : ($override['transport'] ?? null) === 'api';
            // A Mail API não leva o "responder para": mensagem do escritório ao cliente sai pelo SMTP quando há um, para a
            // resposta ir ao escritório. Sem SMTP, vai pela API, e o rodapé diz com quem falar (e-mail do escritório).
            if ($useApi && $override === null && is_string($msg['replyTo'] ?? null) && $this->smtpSettings() !== null) {
                $useApi = false;
            }
            if ($useApi) {
                try {
                    $this->sendViaApi($api, $msg);
                    $delivered = true;
                } catch (MailApiTransportException $e) {
                    // Só vai pelo SMTP quando a API com certeza não aceitou a mensagem (sem risco de chegar duas vezes).
                    $fallback = $override === null && $e->notSent ? $this->smtpSettings() : null;
                    if (! $fallback) {
                        throw $e;
                    }
                    Log::warning('E-mail: API da Hostinger indisponível, enviado pelo SMTP de reserva', ['error' => $e->getMessage()]);
                    $this->sendViaSmtp($fallback, $msg, $owned, $unsubscribe);
                    $delivered = true;
                }
            } else {
                $s = $override ?? $this->smtpSettings();
                if (! $s) {
                    throw new RuntimeException('SMTP não configurado');
                }
                $this->sendViaSmtp($s, $msg, $owned, $unsubscribe);
                $delivered = true;
            }
            if ($owned) {
                $this->markSent($update);
            }
        } catch (Throwable $e) {
            // Depois do SMTP aceitar, FAILED com nova tentativa reenviaria a mensagem: só a baixa SENT falhou.
            if ($delivered) {
                Log::error("E-mail {$owned['id']} enviado, mas a baixa SENT falhou: ".$e->getMessage());

                return;
            }
            if ($owned) {
                $update(['status' => 'FAILED', 'error' => mb_substr($e->getMessage(), 0, 2000)]);
            }
            throw $e;
        }
    }

    /** Envio pela Mail API da Hostinger, com as imagens do modelo embutidas por Content-ID. @param array<string, mixed> $msg */
    private function sendViaApi(MailApiSettings $api, array $msg): void
    {
        $client = $api->client();
        $mailbox = $api->mailboxId();
        if (! $client || ! $mailbox) {
            throw new MailApiTransportException('API de e-mail da Hostinger não conectada.', true);
        }
        $attachments = [];
        foreach (MailTemplates::inlineImages((string) $msg['html']) as $cid => $path) {
            $attachments[] = ['filename' => basename($path), 'content' => base64_encode((string) file_get_contents($path)), 'contentType' => 'image/png', 'cid' => $cid];
        }
        $client->send($mailbox, array_filter([
            'to' => [(string) $msg['to']],
            'displayName' => $api->fromName(),
            'subject' => (string) $msg['subject'],
            'html' => (string) $msg['html'],
            'text' => (string) ($msg['text'] ?? MailTemplates::mailText((string) $msg['html'])),
            'attachments' => $attachments ?: null,
        ], static fn ($v) => $v !== null));
    }

    /**
     * Envio pelo SMTP: Message-ID no domínio do remetente e, nos avisos com preferência, o descadastro em um clique
     * (`List-Unsubscribe` + `List-Unsubscribe-Post`, RFC 8058).
     *
     * @param  array<string, mixed>  $s
     * @param  array<string, mixed>  $msg
     * @param  array<string, mixed>|null  $owned
     */
    private function sendViaSmtp(array $s, array $msg, ?array $owned, ?string $unsubscribe): void
    {
        $email = (new Email)
            ->from(new Address($s['fromEmail'], (string) ($s['fromName'] ?? '')))
            ->replyTo(is_string($msg['replyTo'] ?? null) ? new Address($msg['replyTo']) : new Address(MailTemplates::MAIL_SUPPORT, 'Suporte Orvya'))
            ->to($msg['to'])
            ->subject($msg['subject'])
            ->html($msg['html'])
            ->text($msg['text'] ?? MailTemplates::mailText($msg['html']));
        // Logo do template, em PNG 2x, embutido por Content-ID.
        foreach (MailTemplates::inlineImages($msg['html']) as $cid => $path) {
            $email->embedFromPath($path, $cid, 'image/png');
        }
        $domain = substr(strrchr((string) $s['fromEmail'], '@') ?: '@orvya.net', 1) ?: 'orvya.net';
        if ($owned) {
            $email->getHeaders()->addIdHeader('Message-ID', "outbound-{$owned['id']}@$domain");
        }
        if ($unsubscribe) {
            $email->getHeaders()->addTextHeader('List-Unsubscribe', "<$unsubscribe>");
            $email->getHeaders()->addTextHeader('List-Unsubscribe-Post', 'List-Unsubscribe=One-Click');
        }
        $this->transport($s)->send($email);
    }

    private static function suppressionLabel(string $reason): string
    {
        return match ($reason) {
            'HARD_BOUNCE' => 'devolução permanente',
            'SOFT_BOUNCE' => 'devoluções seguidas',
            default => 'bloqueio manual',
        };
    }

    private function markSent(callable $update): void
    {
        for ($attempt = 0; ; $attempt++) {
            try {
                $update(['status' => 'SENT', 'sentAt' => Carbon::now(), 'error' => null]);

                return;
            } catch (Throwable $e) {
                if ($attempt >= 2) {
                    throw $e;
                }
                usleep(1000000 * 2 ** $attempt);
            }
        }
    }

    /**
     * Os e-mails dos avisos reproduzem o andamento, a publicação ou a atividade: no envio, o destinatário precisa ainda ter
     * o vínculo ativo, o e-mail ligado na preferência e acesso ao registro (o acesso pode ter sido revogado depois de o
     * aviso entrar na fila). Andamento (`matterId`) só sai para escritório em dia, como a coleta; atividade
     * (`activityId`) precisa continuar visível a ele.
     *
     * @param  array{userId: string, prefKey?: string|null, matterId?: string, activityId?: string}  $authorization
     */
    private function authorizedRecipient(OutboundMessage $row, array $authorization): bool
    {
        if (! $row->tenantId) {
            return false;
        }
        $userId = (string) $authorization['userId'];
        $prefKey = $authorization['prefKey'] ?? null;
        if (is_string($prefKey) && $prefKey !== '') {
            $preference = UserPreference::admin()->where('userId', $userId)->first(['notificationPrefs']);
            $prefs = is_array($preference?->notificationPrefs) ? ($preference->notificationPrefs['email'] ?? null) : null;
            if (! NotificationPrefs::emailPrefEnabled($prefs, $prefKey)) {
                return false;
            }
        }

        return self::recipientHasAccess($row->tenantId, $userId, $authorization['matterId'] ?? null, $authorization['activityId'] ?? null, $row->to, $authorization['documentId'] ?? null, $authorization['consultationId'] ?? null);
    }

    /**
     * Vínculo ativo (fora do portal) com usuário ativo e, conforme o caso, acesso ao processo ou à atividade, conferidos na
     * hora do envio. Vale para o e-mail (`$email`: o endereço ainda é o da conta) e para o push dos avisos.
     */
    public static function recipientHasAccess(string $tenantId, string $userId, ?string $matterId = null, ?string $activityId = null, ?string $email = null, ?string $documentId = null, ?string $consultationId = null): bool
    {
        $member = Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('user', fn ($q) => $q->where('isActive', true)->when($email !== null, fn ($u) => $u->where('email', $email)))
            ->whereHas('tenant', fn ($q) => $q->whereNull('deletedAt')->when($matterId !== null, fn ($t) => $t->whereIn('status', ['ACTIVE', 'TRIAL'])))
            ->with('tenant:id,status,trialEndsAt')->first();
        if (! $member) {
            return false;
        }
        // Registro do aviso (atividade, documento ou atendimento): reconfere se ainda o vê, pelo processo a que pertence.
        $scoped = array_filter([
            [Activity::class, $activityId, ActivityUtils::visibleActivityWhere(...)],
            [Document::class, $documentId, ActivityUtils::visibleDocumentWhere(...)],
            [Consultation::class, $consultationId, ActivityUtils::visibleConsultationWhere(...)],
        ], static fn ($check) => $check[1] !== null);
        if ($scoped !== []) {
            $ctx = MemberCtx::from($member, TeamMember::admin()->where('tenantId', $tenantId)->where('userId', $userId)->pluck('teamId')->all());
            foreach ($scoped as [$model, $recordId, $where]) {
                if (! $model::admin()->where('id', $recordId)->where('tenantId', $tenantId)->whereNull('deletedAt')->where($where($ctx))->exists()) {
                    return false;
                }
            }

            return true;
        }
        if ($matterId === null) {
            return true;
        }
        $matter = Matter::admin()->where('id', $matterId)->where('tenantId', $tenantId)->whereNull('deletedAt')->first();
        if (! $matter) {
            return false;
        }
        if ($member->tenant->status === 'TRIAL' && $member->tenant->trialEndsAt && $member->tenant->trialEndsAt->lt(Carbon::now())) {
            return false;
        }
        $team = $matter->teamId ? TeamMember::admin()->where('tenantId', $tenantId)->where('userId', $userId)->where('teamId', $matter->teamId)->first(['teamId']) : null;

        return Permissions::canViewMatter(MemberCtx::from($member, $team ? [$team->teamId] : []), $matter);
    }
}
