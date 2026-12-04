<?php

namespace App\Modules\Support\Inbox;

use App\Models\SupportConversation;
use App\Models\SupportInbox;
use App\Models\SupportMessage;
use App\Modules\Support\SupportChannel;
use App\Modules\Support\SupportMedia;
use App\Modules\Support\SupportRecorder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Canal das caixas de website (o widget, como o Channel::WebWidget do Chatwoot). Sem provedor: enviar grava a mensagem
 * na linha do tempo como enviada e avisa o widget pelo tempo real ({@see WidgetEvents}); o widget busca pela API.
 * Texto, arquivos e botões (a nota do atendimento), sem janela de atendimento nem modelos. A chave da conversa é
 * `web:` e o id do visitante na caixa (SupportContactInbox): uma conversa por visitante, reaberta quando ele volta.
 * Pronto = a caixa ligada.
 */
class WebsiteChannel implements SupportChannel
{
    public const KEY = 'WEBSITE';

    public const MAX_TEXT = 4096;

    public const TYPING_SECONDS = 20;

    public function __construct(private SupportRecorder $recorder, private SupportMedia $media, private WidgetPush $push) {}

    public function key(): string
    {
        return self::KEY;
    }

    public function label(): string
    {
        return 'Website';
    }

    public function keyFor(?string $phone, ?string $externalId = null): ?string
    {
        return $externalId !== null && preg_match('/^[A-Za-z0-9_-]{8,40}$/D', $externalId) ? 'web:'.$externalId : null;
    }

    public function ready(): bool
    {
        return true;
    }

    public function unavailableReason(): ?string
    {
        return null;
    }

    public function capabilities(): array
    {
        return ['windowHours' => null, 'templates' => false, 'buttons' => true, 'media' => SupportMedia::rules(), 'maxText' => self::MAX_TEXT];
    }

    public static function inbox(SupportConversation $c): ?SupportInbox
    {
        return $c->inboxId ? SupportInbox::admin()->where('id', $c->inboxId)->first() : null;
    }

    public function replyBlocked(SupportConversation $c): ?string
    {
        $inbox = self::inbox($c);

        return match (true) {
            ! $inbox => 'A caixa de entrada desta conversa foi excluída.',
            ! $inbox->enabled => 'A caixa "'.$inbox->name.'" está desligada. Ligue em Atendimento › Caixas de entrada.',
            default => null,
        };
    }

    // ---------------------------------------------------------------- envio

    public function sendText(SupportConversation $c, string $text, array $meta): SupportMessage
    {
        return $this->deliver($c, $meta, ['type' => 'text', 'body' => $this->format($text)]);
    }

    public function sendMedia(SupportConversation $c, array $file, ?string $caption, array $meta): SupportMessage
    {
        $media = ['type' => $file['type'], 'mime' => $file['mime'], 'name' => $file['name'], 'size' => $file['size']];
        $m = $this->recorder->outgoing($c, ['author' => $meta['author'], 'senderId' => $meta['senderId'] ?? null, 'action' => $meta['action'], 'type' => $file['type'], 'body' => $caption, 'media' => $media]);
        try {
            $key = SupportMedia::key($c->id, 'OUT', $m->id);
            $this->media->put($key, $file['contents']);
            $media['storageKey'] = $key;
        } catch (Throwable $e) {
            Log::warning('Widget: cópia do arquivo enviado não guardada', ['message' => $m->id, 'error' => $e->getMessage()]);
            $m->update(['status' => 'failed', 'failedAt' => Carbon::now(), 'error' => 'O arquivo não foi guardado. Tente de novo.', 'media' => $media]);

            return $m;
        }
        $m->update(['media' => $media]);

        return $this->finish($c, $m, $meta);
    }

    public function sendInteractive(SupportConversation $c, string $text, array $interactive, array $meta): SupportMessage
    {
        $summary = ['type' => $interactive['type']];
        if ($interactive['type'] === 'button') {
            $summary['buttons'] = array_map(static fn ($b) => ['id' => $b['id'], 'title' => $b['title']], array_slice($interactive['buttons'] ?? [], 0, 3));
        } else {
            $summary['button'] = $interactive['button'] ?? 'Escolher';
            $summary['rows'] = array_values(array_merge(...array_map(static fn ($s) => array_map(static fn ($r) => ['id' => $r['id'], 'title' => $r['title']] + (isset($r['description']) ? ['description' => $r['description']] : []), $s['rows']), $interactive['sections'] ?? [])));
        }

        return $this->deliver($c, $meta, ['type' => 'interactive', 'body' => $this->format($text), 'interactive' => $summary]);
    }

    /**
     * @param  array{author: string, senderId?: string|null, action: string}  $meta
     * @param  array<string, mixed>  $attributes
     */
    private function deliver(SupportConversation $c, array $meta, array $attributes): SupportMessage
    {
        $m = $this->recorder->outgoing($c, ['author' => $meta['author'], 'senderId' => $meta['senderId'] ?? null, 'action' => $meta['action']] + $attributes);

        return $this->finish($c, $m, $meta);
    }

    /** @param  array{author: string}  $meta */
    private function finish(SupportConversation $c, SupportMessage $m, array $meta): SupportMessage
    {
        $now = Carbon::now();
        if ($why = $this->replyBlocked($c)) {
            $m->update(['status' => 'failed', 'failedAt' => $now, 'error' => $why]);

            return $m;
        }
        $m->update(['status' => 'sent', 'sentAt' => $now]);
        // A resposta saiu: o "digitando…" para.
        if ($meta['author'] !== 'CONTACT') {
            SupportConversation::admin()->where('id', $c->id)->whereNotNull('typingUntil')->update(['typingUntil' => null]);
        }
        WidgetEvents::publish($c, 'message.created', ['seq' => (string) $m->seq]);
        // Usuário do app com o widget fechado: push no aparelho.
        $this->push->queue($c, $m);

        return $m;
    }

    // ---------------------------------------------------------------- lida, digitando e arquivos

    /** Sem confirmação de leitura para o visitante; com $typing, o "digitando…" vale por 20 s. Nunca lança. */
    public function markRead(SupportConversation $c, bool $typing = false): void
    {
        if (! $typing) {
            return;
        }
        try {
            SupportConversation::admin()->where('id', $c->id)->update(['typingUntil' => Carbon::now()->addSeconds(self::TYPING_SECONDS)]);
            WidgetEvents::publish($c, 'typing.on');
        } catch (Throwable $e) {
            Log::info('Widget: "digitando…" não gravado', ['conversation' => $c->id, 'error' => $e->getMessage()]);
        }
    }

    /** Os arquivos do widget já chegam guardados (o visitante envia direto para a API). */
    public function fetchMedia(SupportMessage $m, bool $retry = false): array
    {
        return is_array($m->media) ? $m->media : [];
    }

    /** O widget mostra a marcação do WhatsApp (*negrito*, _itálico_, ~riscado~); só apara e limita. */
    public function format(string $text): string
    {
        return mb_substr(trim($text), 0, self::MAX_TEXT);
    }
}
