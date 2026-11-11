<?php

namespace App\Modules\Alerts;

use App\Core\Context\Ctx;
use App\Core\Http\Middleware\DatabaseMaintenance;
use App\Core\Services\EventsService;
use App\Core\Services\SessionService;
use App\Core\Services\SseCapacity;
use App\Core\Support\Js;
use Illuminate\Redis\Connections\PhpRedisConnection;
use Illuminate\Support\Facades\DB;
use Redis;
use RedisException;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Throwable;

/**
 * SSE do usuário: alertas e eventos em tempo real, heartbeat a cada 25s (stream de alerts.controller.ts).
 *
 * O pub/sub não é a fonte de verdade: a leitura usa `read_timeout` curto para o laço conseguir observar a
 * desconexão do cliente, e cada expiração reabre a assinatura. Mensagens no breve intervalo entre duas
 * assinaturas se perdem como no original em queda do Redis; a tela consulta os dados na reconexão.
 *
 * Manutenção de banco (troca ou transferência): a barreira é conferida antes de cada evento e a cada volta do laço
 * (no máximo 5 s); com ela ativa, nenhum evento é entregue e o stream fecha com `retry`, para o navegador reconectar
 * quando a manutenção acabar (a abertura nesse período recebe só o `retry`, no `DatabaseMaintenance`).
 */
class EventStream
{
    private const HEARTBEAT_MS = 25000;

    /** Intervalo em que o processo volta a verificar o cliente enquanto aguarda mensagens. */
    private const READ_TIMEOUT_SECONDS = 5.0;

    /** Espera antes de tentar reconectar a um Redis indisponível. */
    private const RECONNECT_DELAY_MICROSECONDS = 1000000;

    public function __construct(private SessionService $sessions) {}

    public function response(): StreamedResponse
    {
        $userId = Ctx::userId();
        $tenantId = Ctx::tenantId();
        $sessionId = (string) Ctx::get()->sessionId;
        $headers = [
            'Content-Type' => 'text/event-stream; charset=utf-8',
            'Cache-Control' => 'no-cache, no-transform',
            'Connection' => 'keep-alive',
            'X-Accel-Buffering' => 'no',
        ];
        $slot = SseCapacity::acquire();
        if ($slot === null) {
            // Pool cheio (REV-001): responde na hora e pede ao navegador que reconecte em 10 a 20 s,
            // em vez de deixar a conexão na fila do socket sem nenhum byte.
            return new StreamedResponse(static function (): void {
                self::emit('retry: '.random_int(10000, 20000)."\n\n");
            }, 200, $headers);
        }

        return new StreamedResponse(function () use ($userId, $tenantId, $sessionId, $slot): void {
            try {
                $this->run($userId, $tenantId, $sessionId, $slot);
            } finally {
                SseCapacity::release($slot);
            }
        }, 200, $headers);
    }

    private static function emit(string $chunk): void
    {
        echo $chunk;
        if (ob_get_level() > 0) {
            @ob_flush();
        }
        flush();
    }

    /** Sem conexões de banco paradas durante a espera: `canStream` reabre e o laço devolve logo depois. */
    private static function releaseDatabase(): void
    {
        foreach (array_keys((array) config('database.connections')) as $name) {
            DB::disconnect($name);
        }
    }

    /** Autorização atual da sessão; falha de consulta encerra sem enviar payload, como no original. */
    private function authorized(string $sessionId, string $userId, string $tenantId): bool
    {
        try {
            return $this->sessions->canStream($sessionId, $userId, $tenantId);
        } catch (Throwable) {
            return false;
        } finally {
            self::releaseDatabase();
        }
    }

    private function run(string $userId, string $tenantId, string $sessionId, string $slot): void
    {
        ignore_user_abort(true);
        set_time_limit(0);
        while (ob_get_level() > 0) {
            ob_end_flush();
        }
        self::releaseDatabase();
        self::emit("retry: 5000\n");
        self::emit('event: ready'."\n".'data: '.json_encode(['at' => Js::isoFromMs(Js::now())], JSON_UNESCAPED_SLASHES)."\n\n");

        $channel = EventsService::channel($tenantId, $userId);
        $open = true;
        $nextHeartbeat = Js::now() + self::HEARTBEAT_MS;
        while ($open && ! connection_aborted()) {
            try {
                $client = $this->subscriber();
                $client->subscribe([$channel], function ($redis, string $name, string $message) use (&$open, $userId, $tenantId, $sessionId) {
                    if (self::maintenance()) {
                        $open = false;
                    } elseif (! $this->authorized($sessionId, $userId, $tenantId)) {
                        $open = false;
                    } else {
                        self::emit($this->frame($message));
                        if (connection_aborted()) {
                            $open = false;
                        }
                    }
                    if (! $open) {
                        // Fecha o socket: a leitura seguinte falha e o `subscribe` devolve o controle.
                        $redis->close();
                    }
                });
            } catch (RedisException) {
                // Sem mensagens no intervalo de leitura (a phpredis fecha o socket) ou Redis indisponível: reabre a assinatura.
            }
            if (! $open || connection_aborted() || self::maintenance()) {
                break;
            }
            SseCapacity::refresh($slot);
            if (Js::now() >= $nextHeartbeat) {
                $nextHeartbeat = Js::now() + self::HEARTBEAT_MS;
                if (! $this->authorized($sessionId, $userId, $tenantId)) {
                    break;
                }
                self::emit(': heartbeat '.Js::now()."\n\n");
            } else {
                // Comentário vazio: é a escrita que revela ao PHP que o cliente foi embora.
                self::emit(":\n\n");
            }
        }
    }

    /** Barreira de manutenção ativa: encerra com o pedido de reconexão (uma vez por stream). */
    private static function maintenance(): bool
    {
        if (DatabaseMaintenance::blocked() === null) {
            return false;
        }
        self::emit('retry: '.DatabaseMaintenance::STREAM_RETRY_MS."\n\n");

        return true;
    }

    private function subscriber(): Redis
    {
        try {
            /** @var PhpRedisConnection $connection */
            $connection = app('redis')->resolve('default');
            /** @var Redis $client */
            $client = $connection->client();
            $client->setOption(Redis::OPT_READ_TIMEOUT, self::READ_TIMEOUT_SECONDS);

            return $client;
        } catch (Throwable $e) {
            usleep(self::RECONNECT_DELAY_MICROSECONDS);
            throw new RedisException($e->getMessage(), 0, $e);
        }
    }

    private function frame(string $message): string
    {
        $parsed = json_decode($message, true);
        if (json_last_error() === JSON_ERROR_NONE && is_array($parsed)) {
            $type = $parsed['type'] ?? 'message';

            return "event: $type\ndata: $message\n\n";
        }

        return "data: $message\n\n";
    }
}
