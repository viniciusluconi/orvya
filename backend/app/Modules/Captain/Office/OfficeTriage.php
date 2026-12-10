<?php

namespace App\Modules\Captain\Office;

use App\Core\Jobs\JobsService;
use App\Core\Services\FeatureAccess;
use App\Models\CaptainAccount;
use App\Models\Publication;
use App\Modules\Captain\CaptainSettings;
use Illuminate\Support\Carbon;

/**
 * Triagem automática das publicações (10/12/2026): a cada 5 minutos, as publicações que chegaram nos últimos
 * {@see WINDOW_DAYS} dias, ainda não tratadas e sem triagem, entram na fila; cada uma é lida pelo Captain como no
 * botão "Resumir e sugerir prazo" ({@see OfficeTasks::autoTriage()}), e a lista e a página da publicação mostram a
 * urgência, o resumo e o prazo calculado com os feriados do escritório. Nada é criado na agenda: a pessoa confere e
 * adiciona.
 *
 * Só entra escritório com o Captain liberado no plano, as funcionalidades Publicações e Triagem automática ligadas em
 * Configurações › Captain e espaço na parte da franquia reservada à triagem ({@see OfficeAccountService::triageRoom()}).
 */
class OfficeTriage
{
    public const JOB = 'captain-publication-triage';

    public const CRON = 'captain-publication-triage-due';

    /** Publicações mais antigas do que isso não entram (a triagem é do que chega, não do acervo). */
    public const WINDOW_DAYS = 3;

    /** Publicações por escritório em cada volta, e o total da volta. */
    private const PER_TENANT = 15;

    private const PER_TICK = 120;

    public function __construct(
        private JobsService $jobs,
        private OfficePolicy $policy,
        private CaptainSettings $platform,
        private OfficeAccountService $account,
        private OfficeTasks $tasks,
    ) {}

    /** Uma volta do cron: enfileira a triagem das publicações novas dos escritórios que a usam. */
    public function due(): array
    {
        if (! $this->platform->ready()) {
            return ['enfileiradas' => 0, 'motivo' => 'Captain sem chave'];
        }
        $rows = Publication::admin()->from('Publication as p')
            ->where('p.createdAt', '>=', Carbon::now()->subDays(self::WINDOW_DAYS))
            ->where('p.status', 'RECEIVED')
            ->whereNotExists(static fn ($q) => $q->selectRaw('1')->from('CaptainPublicationTriage as t')->whereColumn('t.publicationId', 'p.id'))
            ->orderBy('p.createdAt')
            ->limit(self::PER_TICK * 4)
            ->get(['p.id', 'p.tenantId']);
        $queued = 0;
        foreach ($rows->groupBy('tenantId') as $tenantId => $items) {
            $room = $this->room((string) $tenantId);
            foreach ($items->take(min($room, self::PER_TENANT)) as $p) {
                if ($queued >= self::PER_TICK) {
                    break 2;
                }
                $this->jobs->enqueue(self::JOB, ['publicationId' => $p->id, '__tenantId' => $tenantId], ['jobId' => 'captain-triage:'.$p->id, 'attempts' => 1, 'timeout' => 180, 'removeOnComplete' => ['age' => 600], 'removeOnFail' => ['age' => 3600]]);
                $queued++;
            }
        }

        return ['enfileiradas' => $queued];
    }

    /** Quantas o escritório pode triar agora (0 quando não usa a triagem automática). */
    private function room(string $tenantId): int
    {
        if (! $this->policy->availableFor($tenantId) || ! FeatureAccess::enabled('publications', $tenantId)) {
            return 0;
        }
        $a = CaptainAccount::admin()->where('tenantId', $tenantId)->first();
        if ($a !== null) {
            $f = OfficeAccountService::features($a);
            if (! $f['publications'] || ! $f['triage']) {
                return 0;
            }

            return $this->account->triageRoom($a);
        }
        // Sem preferências salvas: tudo ligado, com o teto da franquia do plano.
        $included = $this->policy->forPlan(OfficePolicy::planOf($tenantId))['includedActions'];

        return max(0, (int) floor($included * OfficeAccountService::TRIAGE_SHARE) - OfficeAccountService::monthActions($tenantId));
    }

    /**
     * O job de uma publicação, no contexto do escritório dela.
     *
     * @param  array<string, mixed>  $data
     */
    public function run(array $data): array
    {
        $p = Publication::query()->where('id', (string) ($data['publicationId'] ?? ''))->first();
        if ($p === null || $p->status !== 'RECEIVED') {
            return ['situacao' => 'FORA'];
        }

        return ['situacao' => $this->tasks->autoTriage($p)];
    }
}
