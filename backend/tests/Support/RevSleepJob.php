<?php

namespace Tests\Support;

use App\Core\Jobs\ReservationHeartbeat;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Queue\InteractsWithQueue;

/** Job de diagnóstico (revisão funcional): dorme para simular uma tarefa longa interrompida pela morte do worker. */
class RevSleepJob implements ShouldQueue
{
    use InteractsWithQueue, Queueable;

    public int $timeout = 1800;

    public function __construct(public int $seconds = 300) {}

    public function handle(): void
    {
        // Mesmo mecanismo do HandlerJob.
        $heartbeat = ReservationHeartbeat::start($this->job);
        try {
            sleep($this->seconds);
        } finally {
            $heartbeat->stop();
        }
    }
}
