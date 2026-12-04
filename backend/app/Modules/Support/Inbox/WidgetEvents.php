<?php

namespace App\Modules\Support\Inbox;

use App\Core\Support\Js;
use App\Models\SupportConversation;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Eventos em tempo real para o widget (como o canal `pubsub_token` do ActionCable no Chatwoot), pelo Redis, para o
 * relay `services/realtime` (`GET /api/v1/widget/stream`). Só avisam que algo mudou: o widget busca as mensagens pela
 * API. Sem o relay, o widget consulta a cada poucos segundos; falha do Redis nunca interrompe a operação.
 */
final class WidgetEvents
{
    public static function channel(string $contactInboxId): string
    {
        return "widget:$contactInboxId";
    }

    /** O visitante da conversa de website (a chave é `web:` e o id do visitante na caixa). */
    public static function visitorOf(SupportConversation $c): ?string
    {
        return $c->channel === WebsiteChannel::KEY && str_starts_with((string) $c->channelKey, 'web:') ? substr((string) $c->channelKey, 4) : null;
    }

    /** @param  array<string, mixed>  $payload */
    public static function publish(SupportConversation $c, string $type, array $payload = []): void
    {
        $visitor = self::visitorOf($c);
        if ($visitor === null) {
            return;
        }
        try {
            Redis::connection()->publish(self::channel($visitor), (string) json_encode([
                'type' => $type,
                'payload' => $payload === [] ? new \stdClass : $payload,
                'at' => Js::isoFromMs(Js::now()),
            ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        } catch (Throwable) {
            // O widget também consulta pela API.
        }
    }
}
