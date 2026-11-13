<?php

namespace App\Modules\Support;

use App\Core\Database\Db;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;

/**
 * Grava as mensagens na linha do tempo e mantém o resumo da conversa (última mensagem, prévia, direção, não lidas e a
 * janela de atendimento). Usado pelo núcleo e pelos canais; não conhece nenhum provedor.
 */
class SupportRecorder
{
    /**
     * Mensagem recebida. Null quando já foi gravada (reentrega do mesmo evento: `wamid` único).
     *
     * @param  array<string, mixed>  $attributes
     */
    public function incoming(SupportConversation $c, array $attributes): ?SupportMessage
    {
        try {
            // Em transação própria (ou savepoint, dentro de outra): a reentrega que bate no índice único não aborta quem chamou.
            $m = Db::adminTx(static fn () => SupportMessage::admin()->create(['conversationId' => $c->id, 'direction' => 'IN', 'author' => 'CONTACT', 'status' => 'received'] + $attributes));
        } catch (UniqueConstraintViolationException) {
            return null;
        }
        $now = Carbon::now();
        SupportConversation::admin()->where('id', $c->id)->update(array_filter([
            'lastInboundAt' => $now,
            'lastMessageAt' => $now,
            'lastDirection' => 'IN',
            'lastPreview' => self::preview($m),
            'unread' => Database::raw('LEAST("unread" + 1, 9999)'),
            'phoneNumberId' => $attributes['phoneNumberId'] ?? null,
            'updatedAt' => $now,
        ], static fn ($v) => $v !== null));

        return $m;
    }

    /**
     * Mensagem enviada (texto, arquivo, botões ou modelo), gravada antes da chamada ao provedor: o canal completa com
     * o resultado (situação, identificador e erro). `$touch` false: a mensagem não mexe no resumo da lista (aviso
     * automático para quem nunca escreveu: a conversa só aparece na lista quando a pessoa responder).
     *
     * @param  array<string, mixed>  $attributes
     */
    public function outgoing(SupportConversation $c, array $attributes, bool $touch = true): SupportMessage
    {
        $m = SupportMessage::admin()->create(['conversationId' => $c->id, 'direction' => 'OUT', 'status' => 'queued'] + $attributes);
        if ($touch) {
            $now = Carbon::now();
            SupportConversation::admin()->where('id', $c->id)->update(['lastMessageAt' => $now, 'lastDirection' => 'OUT', 'lastPreview' => self::preview($m), 'updatedAt' => $now]);
        }

        return $m;
    }

    /** Resumo de uma mensagem para a lista de conversas (até 160 caracteres, sem a marcação de negrito). */
    public static function preview(SupportMessage $m): string
    {
        $text = trim((string) preg_replace('/\s+/u', ' ', str_replace('*', '', (string) $m->body)));
        $media = is_array($m->media) ? $m->media : [];
        $type = $media['type'] ?? (isset(SupportMedia::TYPE_LABELS[$m->type]) ? $m->type : null);
        if ($type) {
            $label = SupportMedia::TYPE_LABELS[$type] ?? 'Arquivo';
            $detail = $text !== '' ? $text : ($type === 'document' ? (string) ($media['name'] ?? '') : '');
            $text = trim('['.$label.'] '.$detail);
        }
        if ($text === '' && $m->templateName) {
            $text = 'Modelo '.$m->templateName;
        }

        return mb_substr($text, 0, 160);
    }
}
