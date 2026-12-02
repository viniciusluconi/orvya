<?php

namespace App\Modules\Email;

use App\Models\EmailInbound;
use App\Modules\Support\SupportConversationsService;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Entrada de uma mensagem de e-mail no Atendimento (canal EMAIL): o texto sem a citação da mensagem anterior, pelo
 * núcleo (SupportConversationsService::receive), que abre a conversa, coloca na fila da equipe e avisa quem atende.
 */
final class EmailSupportInbound
{
    public function __construct(private MailApiSettings $api, private SupportConversationsService $conversations, private EmailChannel $channel) {}

    /**
     * @param  array<string, mixed>  $item  item da listagem da Mail API
     * @param  array<string, string>  $headers
     */
    public function receive(EmailInbound $row, array $item, array $headers): void
    {
        $email = (string) $row->fromEmail;
        $key = $this->channel->keyFor(null, $email);
        $client = $this->api->client();
        $mailbox = $this->api->mailboxId();
        if (! $key || ! $client || ! $mailbox) {
            return;
        }
        try {
            $content = $client->text($mailbox, (int) $row->uid);
            $text = $content['text'] !== '' ? $content['text'] : trim(html_entity_decode(strip_tags((string) preg_replace('/<(br|\/p|\/div)\b[^>]*>/i', "\n", $content['html'])), ENT_QUOTES | ENT_HTML5));
            $body = self::withoutQuote($text);
            $subject = trim((string) $row->subject);
            $attachments = array_values(array_filter((array) ($item['attachments'] ?? []), 'is_array'));
            $note = $attachments !== [] ? "\n\n[".count($attachments).' anexo(s) no e-mail: '.implode(', ', array_map(static fn ($a) => (string) ($a['filename'] ?? $a['name'] ?? 'arquivo'), $attachments)).']' : '';
            $this->conversations->receive(EmailChannel::KEY, $key, ['email' => $email, 'profileName' => $row->fromName], [
                'wamid' => 'mail:'.mb_substr((string) $row->messageId, 0, 190),
                'type' => 'text',
                'body' => mb_substr(($subject !== '' && ! preg_match('/^\s*(re|res|resp)\s*:/i', $subject) ? "Assunto: $subject\n\n" : '').$body.$note, 0, EmailChannel::MAX_TEXT),
            ]);
        } catch (Throwable $e) {
            Log::warning('E-mail: mensagem do atendimento não registrada', ['inbound' => $row->id, 'error' => $e->getMessage()]);
        }
    }

    /** Tira a citação da resposta ("Em ... escreveu:", "On ... wrote:", "-----Mensagem original-----" e linhas com ">"). */
    public static function withoutQuote(string $text): string
    {
        $text = str_replace("\r\n", "\n", $text);
        $lines = explode("\n", $text);
        $out = [];
        foreach ($lines as $line) {
            $t = trim($line);
            if (preg_match('/^(Em .{4,200}escreveu:|On .{4,200}wrote:|-{2,}\s*(Mensagem original|Original Message)\s*-{2,}|De:\s.+|From:\s.+|_{5,})$/iu', $t)) {
                break;
            }
            if (str_starts_with($t, '>')) {
                continue;
            }
            $out[] = rtrim($line);
        }
        $body = trim(implode("\n", $out));

        return $body !== '' ? (string) preg_replace("/\n{3,}/", "\n\n", $body) : trim($text);
    }
}
