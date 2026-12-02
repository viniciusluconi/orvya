<?php

namespace App\Modules\Email;

use App\Models\EmailInbound;
use App\Models\User;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Lê a caixa de envio (Mail API) e classifica cada mensagem nova uma vez só (EmailInbound, único por Message-ID):
 *
 * - BOUNCE: relatório de entrega (mailer-daemon/postmaster ou `multipart/report`). O destinatário e o código saem do
 *   `message/delivery-status`; a devolução entra em Suppressions e a mensagem fica marcada como lida.
 * - AUTO_REPLY: resposta automática (`Auto-Submitted`, `X-Autoreply`, férias/ausência): só registrada.
 * - SUPPORT: escrita para o suporte (suporte@ ou resposta de usuário a um e-mail da plataforma), entregue ao canal
 *   EMAIL do Atendimento quando ele existe.
 * - OTHER: o resto (a caixa também recebe os e-mails da empresa): só registrada, a mensagem fica como está.
 *
 * Roda pelo webhook `message.received` (EmailWebhookController enfileira `email.inbox.sync`) e a cada 10 minutos de
 * reserva. Na primeira execução olha só as últimas mensagens e não abre atendimento para as antigas.
 */
final class InboxSync
{
    public const SUPPORT_ADDRESSES = ['suporte@orvya.net'];

    private const FIRST_RUN_LIMIT = 100;

    private const PAGE_SIZE = 50;

    public function __construct(private MailApiSettings $settings) {}

    /** @return array{processed: int, bounces: int, support: int, skipped?: string} */
    public function run(): array
    {
        $client = $this->settings->client();
        $mailbox = $this->settings->mailboxId();
        if (! $client || ! $mailbox) {
            return ['processed' => 0, 'bounces' => 0, 'support' => 0, 'skipped' => 'not_connected'];
        }
        $lock = Cache::lock('email.inbox.sync', 300);
        if (! $lock->get()) {
            return ['processed' => 0, 'bounces' => 0, 'support' => 0, 'skipped' => 'locked'];
        }
        try {
            return $this->sync($client, $mailbox);
        } finally {
            $lock->release();
        }
    }

    /** @return array{processed: int, bounces: int, support: int} */
    private function sync(HostingerMailClient $client, string $mailbox): array
    {
        $state = $this->settings->inbox();
        $lastUid = isset($state['lastUid']) ? (int) $state['lastUid'] : null;
        $firstRun = $lastUid === null;
        $pending = [];
        for ($page = 1; $page <= 20; $page++) {
            $items = $client->listMessages($mailbox, 'INBOX', $page, self::PAGE_SIZE);
            $stop = false;
            foreach ($items as $item) {
                $uid = (int) ($item['uid'] ?? 0);
                if ($uid <= 0) {
                    continue;
                }
                if ($lastUid !== null && $uid <= $lastUid) {
                    $stop = true;
                    break;
                }
                $pending[] = $item;
                if ($firstRun && count($pending) >= self::FIRST_RUN_LIMIT) {
                    $stop = true;
                    break;
                }
            }
            if ($stop || count($items) < self::PAGE_SIZE) {
                break;
            }
        }
        usort($pending, static fn ($a, $b) => (int) $a['uid'] <=> (int) $b['uid']);
        $result = ['processed' => 0, 'bounces' => 0, 'support' => 0];
        $maxUid = $lastUid ?? 0;
        foreach ($pending as $item) {
            $uid = (int) $item['uid'];
            try {
                $kind = $this->process($client, $mailbox, $item, $firstRun);
                if ($kind === 'BOUNCE') {
                    $result['bounces']++;
                } elseif ($kind === 'SUPPORT') {
                    $result['support']++;
                }
                $result['processed']++;
            } catch (Throwable $e) {
                // A mensagem fica para a próxima execução: o UID só avança até a última processada.
                Log::warning('E-mail: mensagem recebida não processada', ['uid' => $uid, 'error' => $e->getMessage()]);
                break;
            }
            $maxUid = max($maxUid, $uid);
        }
        $this->settings->updateInbox(['lastUid' => $maxUid, 'lastRunAt' => Carbon::now()->toIso8601String(), 'lastResult' => $result]);

        return $result;
    }

    /** @param array<string, mixed> $item item da listagem da Mail API */
    private function process(HostingerMailClient $client, string $mailbox, array $item, bool $firstRun): ?string
    {
        $uid = (int) $item['uid'];
        $messageId = is_string($item['messageId'] ?? null) && $item['messageId'] !== '' ? mb_substr($item['messageId'], 0, 500) : "uid:$uid";
        if (EmailInbound::admin()->where('messageId', $messageId)->exists()) {
            return null;
        }
        $from = is_array($item['from'] ?? null) ? $item['from'] : [];
        $fromEmail = mb_strtolower((string) ($from['address'] ?? ''));
        $to = self::addresses($item['to'] ?? []);
        $cc = self::addresses($item['cc'] ?? []);
        $subject = mb_substr((string) ($item['subject'] ?? ''), 0, 500);
        $receivedAt = is_string($item['date'] ?? null) ? Carbon::parse($item['date']) : null;
        $row = ['uid' => $uid, 'messageId' => $messageId, 'fromEmail' => $fromEmail ?: null, 'fromName' => mb_substr((string) ($from['name'] ?? ''), 0, 200) ?: null, 'toEmails' => mb_substr(implode(', ', array_merge($to, $cc)), 0, 1000) ?: null, 'subject' => $subject ?: null, 'receivedAt' => $receivedAt];

        $source = null;
        $headers = [];
        if (self::looksLikeBounce($fromEmail, $subject)) {
            $source = $client->source($mailbox, $uid);
            $headers = self::headers($source);
        }
        $report = $source !== null ? self::deliveryReport($source) : [];
        if ($report !== [] || ($source !== null && str_contains(strtolower($headers['content-type'] ?? ''), 'report-type=delivery-status'))) {
            $row['kind'] = 'BOUNCE';
            foreach ($report ?: [['recipient' => null, 'status' => null, 'diagnostic' => null, 'action' => null]] as $r) {
                if (! $r['recipient'] || ($r['action'] && ! in_array(strtolower($r['action']), ['failed', 'delayed'], true))) {
                    continue;
                }
                $status = $r['status'] ?: (strtolower((string) $r['action']) === 'delayed' ? '4.0.0' : '5.0.0');
                Suppressions::recordBounce($r['recipient'], $status, (string) $r['diagnostic']);
                $row['bounceEmail'] = mb_substr($r['recipient'], 0, 320);
                $row['bounceStatus'] = mb_substr($status, 0, 20);
                $row['bounceDetail'] = mb_substr((string) $r['diagnostic'], 0, 1000) ?: null;
            }
            $this->store($row);
            try {
                $client->markSeen($mailbox, $uid);
            } catch (Throwable) {
                // Marcar como lida é só arrumação.
            }

            return 'BOUNCE';
        }

        $toSupport = array_intersect(array_merge($to, $cc), self::SUPPORT_ADDRESSES) !== [];
        $fromUser = $fromEmail !== '' && User::admin()->whereRaw('lower(email) = ?', [$fromEmail])->exists();
        $sender = $this->settings->address();
        $replyToUs = $fromUser && $sender && in_array(mb_strtolower($sender), array_merge($to, $cc), true) && preg_match('/^\s*(re|res|resp|enc|fw|fwd)\s*:/i', $subject);
        if (! $toSupport && ! $replyToUs) {
            $row['kind'] = 'OTHER';
            $this->store($row);

            return 'OTHER';
        }
        $source ??= $client->source($mailbox, $uid);
        $headers = $headers ?: self::headers($source);
        if (self::isAutomatic($headers, $subject)) {
            $row['kind'] = 'AUTO_REPLY';
            $this->store($row);

            return 'AUTO_REPLY';
        }
        if (self::isBulk($headers) || self::isNoReply($fromEmail) || $fromEmail === '' || $fromEmail === mb_strtolower((string) $sender)) {
            $row['kind'] = 'OTHER';
            $this->store($row);

            return 'OTHER';
        }
        $row['kind'] = 'SUPPORT';
        $stored = $this->store($row);
        $recent = ! $firstRun || ($receivedAt && $receivedAt->gt(Carbon::now()->subDay()));
        if ($stored && $recent && app()->bound(EmailSupportInbound::class)) {
            app(EmailSupportInbound::class)->receive($stored, $item, $headers);
        }

        return 'SUPPORT';
    }

    /** @param array<string, mixed> $row */
    private function store(array $row): ?EmailInbound
    {
        try {
            return EmailInbound::admin()->create($row);
        } catch (UniqueConstraintViolationException) {
            return null;
        }
    }

    /** @return list<string> */
    private static function addresses(mixed $list): array
    {
        return array_values(array_filter(array_map(static fn ($a) => is_array($a) && is_string($a['address'] ?? null) ? mb_strtolower($a['address']) : null, is_array($list) ? $list : [])));
    }

    /** Remetente automático (noreply, notificações, sistemas): não abre atendimento. */
    public static function isNoReply(string $fromEmail): bool
    {
        $local = explode('@', $fromEmail)[0] ?? '';

        return (bool) preg_match('/^(no[._-]?reply|nao[._-]?responda|n[aã]o[._-]?responder|do[._-]?not[._-]?reply|notifica(tion|cao|coes)s?|alerts?|mailer|bounces?|nfe|nfse)([._+-]|$)|[._-](no[._-]?reply|noreply)$/i', $local);
    }

    public static function looksLikeBounce(string $fromEmail, string $subject): bool
    {
        $local = explode('@', $fromEmail)[0] ?? '';

        return in_array($local, ['mailer-daemon', 'postmaster', 'mail-daemon', 'bounce', 'bounces'], true)
            || (bool) preg_match('/^(returned mail|undeliver|delivery status notification|mail delivery (failed|subsystem)|failure notice|não foi possível entregar|mensagem não entregue|falha na entrega)/i', $subject);
    }

    /** Cabeçalhos principais (nomes em minúsculas, linhas dobradas desfeitas). @return array<string, string> */
    public static function headers(string $source): array
    {
        $head = preg_split("/\r?\n\r?\n/", $source, 2)[0] ?? '';
        $head = preg_replace("/\r?\n[ \t]+/", ' ', $head) ?? $head;
        $out = [];
        foreach (preg_split("/\r?\n/", $head) ?: [] as $line) {
            if (preg_match('/^([A-Za-z0-9-]+):\s*(.*)$/', $line, $m)) {
                $out[strtolower($m[1])] ??= trim($m[2]);
            }
        }

        return $out;
    }

    /**
     * Destinatários do relatório de entrega (RFC 3464): Final-Recipient (ou Original-Recipient), Action, Status e
     * Diagnostic-Code de cada bloco do `message/delivery-status`.
     *
     * @return list<array{recipient: string|null, action: string|null, status: string|null, diagnostic: string|null}>
     */
    public static function deliveryReport(string $source): array
    {
        $pos = stripos($source, 'message/delivery-status');
        if ($pos === false) {
            return [];
        }
        $part = substr($source, $pos, 20000);
        // Quoted-printable: desfaz as quebras suaves antes de ler os campos.
        $part = preg_replace("/=\r?\n/", '', $part) ?? $part;
        $part = preg_replace("/\r?\n[ \t]+/", ' ', $part) ?? $part;
        $out = [];
        foreach (preg_split("/\r?\n\r?\n/", $part) ?: [] as $block) {
            if (! preg_match('/^(Final|Original)-Recipient:\s*(?:rfc822;)?\s*<?([^\s>;]+@[^\s>;]+)>?/mi', $block, $rm)) {
                continue;
            }
            preg_match('/^Action:\s*(\S+)/mi', $block, $am);
            preg_match('/^Status:\s*([245]\.\d{1,3}\.\d{1,3})/mi', $block, $sm);
            preg_match('/^Diagnostic-Code:\s*(?:smtp;\s*)?(.+)$/mi', $block, $dm);
            $out[] = ['recipient' => mb_strtolower(quoted_printable_decode($rm[2])), 'action' => $am[1] ?? null, 'status' => $sm[1] ?? null, 'diagnostic' => isset($dm[1]) ? mb_substr(trim(quoted_printable_decode($dm[1])), 0, 500) : null];
        }

        return $out;
    }

    /** @param array<string, string> $headers */
    public static function isAutomatic(array $headers, string $subject): bool
    {
        $auto = strtolower($headers['auto-submitted'] ?? 'no');

        return ($auto !== '' && $auto !== 'no')
            || isset($headers['x-autoreply']) || isset($headers['x-autorespond'])
            || (bool) preg_match('/^(resposta autom[aá]tica|auto(matic)?[ -]?reply|out of (the )?office|ausente|f[eé]rias|automatic response)/i', $subject);
    }

    /** @param array<string, string> $headers */
    public static function isBulk(array $headers): bool
    {
        return isset($headers['list-unsubscribe']) || isset($headers['list-id'])
            || in_array(strtolower($headers['precedence'] ?? ''), ['bulk', 'list', 'junk'], true);
    }
}
