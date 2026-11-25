<?php

namespace App\Modules\Support\Site;

use App\Core\Errors\Errors;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Modules\Support\SupportChannel;
use App\Modules\Support\SupportRecorder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Canal do site: o chat do orvya.net, que o servidor do site repassa pela API com a chave (`/public/site/chat*`,
 * {@see SiteChatService}). Sem provedor: a entrega só grava a mensagem na linha do tempo, e o visitante a busca na
 * consulta seguinte. Só texto (até 1.000 caracteres), sem janela de atendimento, modelos, botões nem arquivos, e o
 * assistente de IA nunca responde por aqui (a política de privacidade não cobre IA no site). "Digitando…" da equipe
 * fica em `typingUntil` por 20 s. Pronto = chat ligado nos ajustes ({@see SiteChatSettings}).
 */
class SiteChatChannel implements SupportChannel
{
    public const KEY = 'SITE';

    public const MAX_TEXT = 1000;

    public const TYPING_SECONDS = 20;

    public function __construct(private SiteChatSettings $settings, private SupportRecorder $recorder) {}

    public function key(): string
    {
        return self::KEY;
    }

    public function label(): string
    {
        return 'Site';
    }

    /** O site não tem número: a chave é `site:` e o id aleatório da conversa, criada pelo SiteChatService. */
    public function keyFor(?string $phone, ?string $externalId = null): ?string
    {
        return $externalId !== null && preg_match('/^[A-Za-z0-9_-]{16,64}$/D', $externalId) ? 'site:'.$externalId : null;
    }

    public function ready(): bool
    {
        return $this->settings->enabled();
    }

    public function unavailableReason(): ?string
    {
        return $this->ready() ? null : 'O chat do site está desligado. Ligue em Atendimento › Ajustes do atendimento.';
    }

    public function capabilities(): array
    {
        return ['windowHours' => null, 'templates' => false, 'buttons' => false, 'media' => [], 'maxText' => self::MAX_TEXT, 'assistant' => false];
    }

    public function replyBlocked(SupportConversation $c): ?string
    {
        return $this->unavailableReason();
    }

    // ---------------------------------------------------------------- envio

    /** Grava a mensagem como enviada (o visitante busca na próxima consulta); com o chat desligado, fica como falha. */
    public function sendText(SupportConversation $c, string $text, array $meta): SupportMessage
    {
        $text = $this->format($text);
        $m = $this->recorder->outgoing($c, ['author' => $meta['author'], 'senderId' => $meta['senderId'] ?? null, 'action' => $meta['action'], 'type' => 'text', 'body' => $text]);
        $now = Carbon::now();
        if (! $this->ready()) {
            $m->update(['status' => 'failed', 'failedAt' => $now, 'error' => (string) $this->unavailableReason()]);

            return $m;
        }
        $m->update(['status' => 'sent', 'sentAt' => $now]);
        // A resposta da equipe saiu: o "digitando…" para.
        if ($meta['author'] === 'TEAM') {
            SupportConversation::admin()->where('id', $c->id)->whereNotNull('typingUntil')->update(['typingUntil' => null]);
        }

        return $m;
    }

    public function sendMedia(SupportConversation $c, array $file, ?string $caption, array $meta): SupportMessage
    {
        throw Errors::rule('SUPPORT_MEDIA_UNAVAILABLE', 'O chat do site só aceita texto: o arquivo não foi enviado.');
    }

    public function sendInteractive(SupportConversation $c, string $text, array $interactive, array $meta): SupportMessage
    {
        throw Errors::rule('SUPPORT_BUTTONS_UNAVAILABLE', 'O chat do site não tem botões nem listas: envie só texto.');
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
        } catch (Throwable $e) {
            Log::info('Chat do site: "digitando…" não gravado', ['conversation' => $c->id, 'error' => $e->getMessage()]);
        }
    }

    public function fetchMedia(SupportMessage $m, bool $retry = false): array
    {
        return is_array($m->media) ? $m->media : [];
    }

    // ---------------------------------------------------------------- formato e assistente

    /**
     * Texto simples, sem a marcação do WhatsApp: `*negrito*` e `**negrito**` perdem os asteriscos (as respostas
     * automáticas do núcleo escrevem *Orvya*), link em Markdown vira "texto: endereço", e até 1.000 caracteres.
     */
    public function format(string $text): string
    {
        $text = (string) preg_replace('/\*\*(.+?)\*\*/u', '$1', $text);
        $text = (string) preg_replace('/(?<![\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])/u', '$1', $text);
        $text = (string) preg_replace('/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/u', '$1: $2', $text);

        return mb_substr(trim($text), 0, self::MAX_TEXT);
    }

    public function promptSection(): string
    {
        return 'Canal: chat do site. O assistente de IA não responde este canal; as mensagens vão para a equipe.';
    }

    public function history(SupportConversation $c, int $limit = 40): array
    {
        $rows = SupportMessage::admin()->where('conversationId', $c->id)->orderByDesc('seq')->limit($limit)->get(['direction', 'author', 'body', 'createdAt']);

        return $rows->reverse()->values()->map(static fn (SupportMessage $m) => [
            'role' => $m->direction === 'IN' ? 'user' : 'assistant',
            'text' => match (true) {
                $m->direction === 'OUT' && $m->author === 'TEAM' => '[Equipe] '.$m->body,
                $m->direction === 'OUT' => '[Resposta automática] '.$m->body,
                default => (string) $m->body,
            },
            'at' => $m->createdAt->toIso8601ZuluString('millisecond'),
        ])->all();
    }
}
