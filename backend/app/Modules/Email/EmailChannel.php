<?php

namespace App\Modules\Email;

use App\Models\EmailInbound;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Modules\Support\SupportChannel;
use App\Modules\Support\SupportRecorder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Canal E-mail do atendimento: quem escreve para suporte@orvya.net (ou responde a um e-mail da plataforma) cai na fila
 * do Atendimento, e a resposta da equipe sai pela Mail API da caixa conectada, em resposta à última mensagem da pessoa
 * (`inReplyTo`, o que mantém a conversa no mesmo fio no cliente de e-mail). Sem janela, modelos nem botões: os botões
 * das respostas automáticas viram uma lista numerada no texto.
 */
class EmailChannel implements SupportChannel
{
    public const KEY = 'EMAIL';

    public const MAX_TEXT = 20000;

    public function __construct(private MailApiSettings $api, private SupportRecorder $recorder) {}

    public function key(): string
    {
        return self::KEY;
    }

    public function label(): string
    {
        return 'E-mail';
    }

    /** `mail:` e o endereço em minúsculas. */
    public function keyFor(?string $phone, ?string $externalId = null): ?string
    {
        $email = $externalId ? mb_strtolower(trim($externalId)) : '';

        return $email !== '' && filter_var($email, FILTER_VALIDATE_EMAIL) ? 'mail:'.$email : null;
    }

    public function ready(): bool
    {
        return $this->api->connected();
    }

    public function unavailableReason(): ?string
    {
        return $this->api->connected() ? null : 'A API de e-mail da Hostinger não está conectada (Super Admin › Integrações › E-mail).';
    }

    public function capabilities(): array
    {
        return ['windowHours' => null, 'templates' => false, 'buttons' => false, 'media' => [], 'maxText' => self::MAX_TEXT];
    }

    public function replyBlocked(SupportConversation $c): ?string
    {
        if ($why = $this->unavailableReason()) {
            return $why;
        }

        return self::target($c) ? null : 'Conversa sem endereço de e-mail.';
    }

    public static function target(SupportConversation $c): ?string
    {
        return str_starts_with($c->channelKey, 'mail:') && strlen($c->channelKey) > 5 ? substr($c->channelKey, 5) : null;
    }

    public function sendText(SupportConversation $c, string $text, array $meta): SupportMessage
    {
        $text = $this->format($text);
        $m = $this->recorder->outgoing($c, ['author' => $meta['author'], 'senderId' => $meta['senderId'] ?? null, 'action' => $meta['action'], 'type' => 'text', 'body' => $text]);
        $this->deliver($c, $m, $text);

        return $m;
    }

    public function sendMedia(SupportConversation $c, array $file, ?string $caption, array $meta): SupportMessage
    {
        $media = ['type' => $file['type'], 'mime' => $file['mime'], 'name' => $file['name'], 'size' => $file['size']];
        $m = $this->recorder->outgoing($c, ['author' => $meta['author'], 'senderId' => $meta['senderId'] ?? null, 'action' => $meta['action'], 'type' => $file['type'], 'body' => $caption, 'media' => $media]);
        $this->deliver($c, $m, (string) ($caption ?? ''), [['filename' => $file['name'], 'content' => base64_encode($file['contents']), 'contentType' => $file['mime']]]);

        return $m;
    }

    public function sendInteractive(SupportConversation $c, string $text, array $interactive, array $meta): SupportMessage
    {
        $options = $interactive['type'] === 'button'
            ? array_map(static fn ($b) => (string) $b['title'], $interactive['buttons'] ?? [])
            : array_merge(...array_map(static fn ($s) => array_map(static fn ($r) => (string) $r['title'], $s['rows'] ?? []), $interactive['sections'] ?? [[]]));
        $lines = [];
        foreach (array_values($options) as $i => $title) {
            $lines[] = ($i + 1).'. '.$title;
        }

        return $this->sendText($c, trim($text."\n\n".implode("\n", $lines)), $meta);
    }

    public function markRead(SupportConversation $c, bool $typing = false): void
    {
        try {
            $client = $this->api->client();
            $mailbox = $this->api->mailboxId();
            $last = $this->lastInbound($c);
            if ($client && $mailbox && $last) {
                $client->markSeen($mailbox, (int) $last->uid);
            }
        } catch (Throwable $e) {
            Log::info('E-mail: não foi possível marcar a mensagem como lida', ['conversation' => $c->id, 'error' => $e->getMessage()]);
        }
    }

    public function fetchMedia(SupportMessage $m, bool $retry = false): array
    {
        return is_array($m->media) ? $m->media : [];
    }

    /** Texto simples: sem a marcação do WhatsApp (*negrito*) nem do Markdown, até 20 mil caracteres. */
    public function format(string $text): string
    {
        $text = (string) preg_replace('/\*\*(.+?)\*\*/u', '$1', $text);
        $text = (string) preg_replace('/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/u', '$1: $2', $text);

        return mb_substr(trim($text), 0, self::MAX_TEXT);
    }

    /** @param list<array<string, string>> $attachments */
    private function deliver(SupportConversation $c, SupportMessage $m, string $text, array $attachments = []): void
    {
        $to = self::target($c);
        $client = $this->api->client();
        $mailbox = $this->api->mailboxId();
        if (! $to || ! $client || ! $mailbox) {
            $m->update(['status' => 'failed', 'failedAt' => Carbon::now(), 'error' => $to ? (string) $this->unavailableReason() : 'Conversa sem endereço de e-mail.']);

            return;
        }
        if ($blocked = Suppressions::activeFor($to)) {
            $m->update(['status' => 'failed', 'failedAt' => Carbon::now(), 'error' => 'Endereço bloqueado por devolução: '.mb_substr((string) $blocked->detail, 0, 300)]);

            return;
        }
        $last = $this->lastInbound($c);
        $subject = $last?->subject ? (preg_match('/^\s*(re|res)\s*:/i', $last->subject) ? $last->subject : 'Re: '.$last->subject) : 'Atendimento Orvya';
        $html = '<div style="font-family:Inter,-apple-system,Segoe UI,Roboto,sans-serif;font-size:15px;line-height:24px;color:#2b2b2b">'
            .nl2br(e($text), false)
            .'<p style="margin:24px 0 0;font-size:13px;line-height:20px;color:#747474">Equipe Orvya · <a href="https://orvya.net" style="color:#2781F6">orvya.net</a><br>Responda este e-mail para continuar o atendimento.</p></div>';
        $payload = array_filter([
            'to' => [$to],
            'displayName' => 'Suporte Orvya',
            'subject' => mb_substr($subject, 0, 250),
            'text' => $text."\n\n--\nEquipe Orvya · orvya.net\nResponda este e-mail para continuar o atendimento.",
            'html' => $html,
            'attachments' => $attachments ?: null,
            'inReplyTo' => $last ? ['uid' => (int) $last->uid, 'folder' => 'INBOX'] : null,
        ], static fn ($v) => $v !== null);
        try {
            $client->send($mailbox, $payload);
            $m->update(['status' => 'sent', 'sentAt' => Carbon::now(), 'error' => null]);
        } catch (Throwable $e) {
            // A mensagem citada pode ter sido apagada da caixa: tenta uma vez sem a referência.
            if (isset($payload['inReplyTo']) && $e instanceof MailApiTransportException && $e->status === 404) {
                unset($payload['inReplyTo']);
                try {
                    $client->send($mailbox, $payload);
                    $m->update(['status' => 'sent', 'sentAt' => Carbon::now(), 'error' => null]);

                    return;
                } catch (Throwable $e2) {
                    $e = $e2;
                }
            }
            $m->update(['status' => 'failed', 'failedAt' => Carbon::now(), 'error' => mb_substr($e->getMessage(), 0, 500)]);
            Log::warning('E-mail: resposta do atendimento não enviada', ['message' => $m->id, 'error' => $e->getMessage()]);
        }
    }

    /** Última mensagem recebida da conversa, com o UID e o assunto da caixa. */
    private function lastInbound(SupportConversation $c): ?EmailInbound
    {
        $wamid = SupportMessage::admin()->where('conversationId', $c->id)->where('direction', 'IN')->where('wamid', 'like', 'mail:%')->orderByDesc('seq')->value('wamid');

        return $wamid ? EmailInbound::admin()->where('messageId', substr((string) $wamid, 5))->first() : null;
    }
}
