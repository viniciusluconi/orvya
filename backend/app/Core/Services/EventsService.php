<?php

namespace App\Core\Services;

use App\Core\Context\Ctx;
use App\Core\Support\Js;
use Illuminate\Support\Facades\Redis;
use Throwable;

/** Eventos em tempo real para a SPA via SSE. O pub/sub não é a fonte de verdade: falhas não interrompem a operação. */
class EventsService
{
    public static function channel(string $tenantId, string $userId): string
    {
        return "events:tenant:$tenantId:user:$userId";
    }

    /** @param array<string, mixed> $payload */
    public function publish(string $userId, string $type, array $payload = [], ?string $tenantId = null): void
    {
        $tenantId ??= Ctx::tenantId();
        try {
            Redis::connection()->publish(self::channel($tenantId, $userId), json_encode([
                'type' => $type,
                'payload' => $payload === [] ? new \stdClass : $payload,
                'at' => Js::isoFromMs(Js::now()), // `gmdate` não tem milissegundos (REV-025)
            ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        } catch (Throwable) {
            // Redis offline não deve prender commits nem slots dos workers.
        }
    }
}
