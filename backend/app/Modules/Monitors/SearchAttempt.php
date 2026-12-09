<?php

namespace App\Modules\Monitors;

use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Models\LawsuitMonitor;
use App\Modules\Matters\CourtDataProvider;
use App\Modules\Matters\EngineCourtDataProvider;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Uma tentativa de busca (`searchAttempt`): se a situação ainda está pendente, se a tentativa continua ativa (não foi
 * pausada nem removida), a fila que a executa e o aviso que a fonte usa para conferir isso a cada etapa.
 */
class SearchAttempt
{
    public const PENDING = Schemas::LAWSUIT_MONITOR_PENDING_STATUSES;

    public function __construct(
        private CourtDataProvider $court,
        private JobsService $jobs,
    ) {}

    public static function isPending(string $status): bool
    {
        return in_array($status, self::PENDING, true);
    }

    /** O provedor real confere a busca no banco a cada etapa; o fictício chama a função. */
    public function activeCheck(string $id, int $attempt): mixed
    {
        return $this->court instanceof EngineCourtDataProvider
            ? ['lawsuitMonitorId' => $id, 'attempt' => $attempt]
            : fn () => $this->assertSearchActive($id, $attempt);
    }

    public function searchIsActive(string $id, int $attempt): bool
    {
        return LawsuitMonitor::query()->where('id', $id)->where('searchAttempt', $attempt)->whereNull('pausedAt')->exists();
    }

    public function assertSearchActive(string $id, int $attempt): void
    {
        if (! $this->searchIsActive($id, $attempt)) {
            throw Errors::conflict('SEARCH_STOPPED', 'A execução desta busca foi pausada ou removida.');
        }
    }

    public function enqueueSearch(string $id, int $attempt): void
    {
        try {
            if (! $this->searchIsActive($id, $attempt)) {
                return;
            }
            $this->jobs->enqueue('monitors.search', ['id' => $id, 'attempt' => $attempt], ['jobId' => "monitor-search-$id-$attempt", 'attempts' => 5, 'backoff' => ['type' => 'exponential', 'delay' => 10000]]);
        } catch (Throwable) {
            Log::warning("Busca $id aguarda recuperação da fila.");
        }
    }
}
