<?php

namespace App\Core\Jobs;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Throwable;

/** Executa na fila um handler registrado em JobsService pelo nome. */
class HandlerJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable;

    public int $tries;

    public int $timeout;

    public bool $failOnTimeout = true;

    /**
     * @param  array<string, mixed>  $data
     * @param  array<string, mixed>  $opts
     */
    public function __construct(
        public string $jobId,
        public string $jobName,
        public array $data,
        public array $opts,
    ) {
        $this->tries = max(1, (int) ($opts['attempts'] ?? 1));
        $this->timeout = (int) ($opts['timeout'] ?? 1800);
        $this->onQueue(in_array($opts['queue'] ?? null, JobsService::QUEUES, true) ? $opts['queue'] : JobsService::QUEUE);
    }

    /** @return list<int> atrasos em segundos entre as tentativas */
    public function backoff(): array
    {
        $backoff = $this->opts['backoff'] ?? null;
        if (! $backoff) {
            return [0];
        }
        $delay = max(1, (int) ceil((int) ($backoff['delay'] ?? 0) / 1000));
        $out = [];
        for ($i = 0; $i < min($this->tries - 1, 16); $i++) {
            $out[] = ($backoff['type'] ?? 'fixed') === 'exponential' ? min($delay * (2 ** $i), 86400) : $delay;
        }

        return $out === [] ? [$delay] : $out;
    }

    public function handle(JobsService $jobs): void
    {
        // Renova a reserva enquanto o handler roda: se o worker morrer, o job volta à fila em segundos, não em 1 h.
        $heartbeat = ReservationHeartbeat::start($this->job);
        try {
            $jobs->execute($this->jobId, $this->jobName, $this->data, $this->attempts() - 1, $this->tries, $this->opts);
        } finally {
            $heartbeat->stop();
        }
    }

    public function failed(?Throwable $e): void
    {
        app(JobsService::class)->markFailed($this->jobId, $e?->getMessage() ?? 'Falha desconhecida', $this->opts);
    }

    public function displayName(): string
    {
        return $this->jobName;
    }

    /** @return list<string> */
    public function tags(): array
    {
        $tags = ['job:'.$this->jobName];
        if (! empty($this->data['__tenantId'])) {
            $tags[] = 'tenant:'.$this->data['__tenantId'];
        }

        return $tags;
    }
}
