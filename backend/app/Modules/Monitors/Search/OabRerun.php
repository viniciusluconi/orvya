<?php

namespace App\Modules\Monitors\Search;

use App\Core\Context\Ctx;
use App\Core\Database\Casts\JsonValue;
use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Support\Js;
use App\Models\Court;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\Membership;
use App\Modules\Alerts\AlertsService;
use App\Modules\Matters\CourtDataProvider;
use App\Modules\Matters\CourtLink;
use App\Modules\Monitors\MonitorLocks;
use App\Modules\Monitors\Schemas;
use App\Modules\Monitors\SearchAttempt;
use App\Modules\SearchApi\SearchApiService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Releitura semanal das buscas por OAB (cron `monitors.oab.weekly`), opcional e configurada em API Buscas: procura o
 * período desde a última leitura e acrescenta ao resultado os processos que ainda não estavam lá.
 */
class OabRerun
{
    /** `errorCode` da busca concluída cuja última releitura semanal por OAB falhou (a situação da busca não muda). */
    public const OAB_RERUN_FAILED = 'OAB_RERUN_FAILED';

    private const OAB_RERUN_FAILURE = 'A última releitura semanal da OAB não foi concluída. A próxima releitura procura de novo o mesmo período, sem perder processos.';

    public function __construct(
        private AuditService $audit,
        private AlertsService $alerts,
        private CourtDataProvider $court,
        private SearchApiService $searchApi,
        private MonitorLocks $locks,
        private SearchAttempt $attempt,
    ) {}

    public function rerunOab(): array
    {
        // Releitura opcional da OAB, configurada em API Buscas.
        if (! $this->searchApi->weeklyOabRerun()) {
            return ['searches' => 0, 'added' => 0];
        }
        // As lidas há mais tempo primeiro (as que falharam não avançam `lastSyncAt`): acima do teto, nenhuma fica sempre de fora.
        $rows = LawsuitMonitor::admin()->where('mode', 'OAB_BATCH')->whereNull('pausedAt')->whereIn('status', ['FOUND', 'NOT_FOUND', 'LINKED'])
            ->orderByRaw('"lastSyncAt" ASC NULLS FIRST')->orderBy('id')->limit(5000)->get();
        $added = 0;
        foreach ($rows as $row) {
            if (! Js::truthy($row->oabNumber) || ! Js::truthy($row->oabUf) || ! Js::truthy($row->createdById)) {
                continue;
            }
            $now = Carbon::now();
            $active = Membership::admin()->where('tenantId', $row->tenantId)->where('userId', $row->createdById)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
                ->whereHas('user', static fn ($u) => $u->where('isActive', true))
                ->whereHas('tenant', static fn ($t) => $t->whereNull('deletedAt')->where(static fn ($w) => $w->where('status', 'ACTIVE')->orWhere(static fn ($x) => $x->where('status', 'TRIAL')->where(static fn ($e) => $e->whereNull('trialEndsAt')->orWhere('trialEndsAt', '>', $now)))))
                ->first();
            // Sem a busca de processos no plano, a releitura não consulta a fonte nem avisa (como as demais rotinas).
            if (! $active || ! FeatureAccess::enabled('lawsuitSearch', $row->tenantId)) {
                continue;
            }
            $discovered = [];
            try {
                $discovered = Ctx::runAsTenant($row->tenantId, function () use ($row) {
                    $court = Js::truthy($row->courtId) ? Court::admin()->find($row->courtId) : null;
                    $startedAt = Carbon::now();
                    $gaps = null;
                    $fresh = $this->court->searchByOab($row->oabNumber, $row->oabUf, $court?->code, $row->lastSyncAt, [
                        'idempotencyKey' => "orvya:rerun:{$row->id}:{$row->searchAttempt}", 'assertActive' => $this->attempt->activeCheck($row->id, $row->searchAttempt),
                        'onGaps' => static function (array $found) use (&$gaps) {
                            $gaps = OabGaps::of($found);
                        },
                    ]);

                    // Relê sob bloqueio: importações concluídas durante a consulta não podem perder o vínculo gravado.
                    return Db::tx(function () use ($row, $fresh, $startedAt, $gaps) {
                        $this->locks->lockRow('LawsuitMonitor', $row->id, $row->tenantId);
                        $current = LawsuitMonitor::query()->where('id', $row->id)->where('tenantId', $row->tenantId)->first();
                        if (! $current || $current->pausedAt || $current->searchAttempt !== $row->searchAttempt) {
                            return [];
                        }
                        $previous = CourtLink::monitorResults($current->result);
                        $known = array_column($previous, 'cnjNumber');
                        $new = array_values(array_filter($fresh, static fn ($item) => ! in_array($item['cnjNumber'], $known, true)));
                        $notice = $this->rerunNotice($current, $gaps, [...$known, ...array_column($new, 'cnjNumber')]);
                        // Leitura incompleta não avança a data: a próxima releitura procura de novo o mesmo período.
                        $synced = $gaps?->incomplete ? [] : ['lastSyncAt' => $startedAt];
                        // Na busca das boas-vindas, a pendência faz o cron `monitors.auto-import.recover` cadastrar os novos.
                        $pending = $current->autoImport && AutoImport::hasOpen([...$previous, ...$new]) ? ['autoImportPending' => true] : [];
                        $data = ($new !== [] ? ['result' => JsonValue::encode([...$previous, ...$new]), 'status' => 'FOUND'] : []) + $synced + $notice + $pending;
                        if ($data !== []) {
                            LawsuitMonitor::query()->where('id', $row->id)->where('tenantId', $row->tenantId)->update($data);
                        }

                        return $new;
                    });
                });
            } catch (Throwable $error) {
                Log::warning("Falha na releitura OAB {$row->id}: ".$error::class);
                $this->markOabRerunFailure($row);

                continue;
            }
            if ($discovered === []) {
                continue;
            }
            $added += count($discovered);
            // Os resultados já estão gravados: uma falha no aviso não vira falha da releitura.
            try {
                Ctx::runAsTenant($row->tenantId, function () use ($row, $discovered) {
                    $count = count($discovered);
                    $this->alerts->notify($row->createdById, ['tenantId' => $row->tenantId, 'category' => 'MOVEMENT', 'prefKey' => 'movements',
                        'title' => $count === 1 ? '1 novo processo encontrado pela OAB' : "$count novos processos encontrados pela OAB",
                        ...($row->autoImport ? ['body' => SearchRunner::AUTO_IMPORT_NOTICE] : []),
                        'link' => Schemas::lawsuitSearchResultsPath($row->id, $row->mode)]);
                    $this->audit->log(['action' => 'lawsuitMonitor.oab.rerun', 'entity' => 'LawsuitMonitor', 'entityId' => $row->id, 'after' => ['added' => $count]]);
                });
            } catch (Throwable $error) {
                Log::warning("Aviso da releitura OAB {$row->id} não entregue: ".$error::class);
            }
        }

        return ['searches' => $rows->count(), 'added' => $added];
    }

    /**
     * Aviso da releitura que terminou: incompleta, fica como a que falhou; inteira, apaga o aviso de falha anterior. Os números
     * sem as duas partes se somam aos das leituras anteriores, menos os que já entraram na busca ou no escritório. O aviso da
     * busca original incompleta continua, porque é de outro período.
     *
     * @param  list<string>  $known
     * @return array<string, ?string>
     */
    private function rerunNotice(LawsuitMonitor $current, ?OabGaps $gaps, array $known): array
    {
        $gaps = ($gaps ?? OabGaps::of([]))->after($current->withoutParties);
        $registered = $gaps->withoutParties === [] ? [] : Matter::query()->where('tenantId', $current->tenantId)->whereIn('cnjNumber', $gaps->withoutParties)->whereNull('deletedAt')->pluck('cnjNumber')->all();
        $gaps = $gaps->without([...$known, ...$registered]);
        $fields = match (true) {
            $current->errorCode === OabGaps::PARTIAL => $gaps->asIncomplete()->fields(),
            $gaps->incomplete => [...$gaps->fields(), ...self::failure($gaps)],
            default => $gaps->fields(),
        };

        return ['withoutParties' => Db::arrayParam($fields['withoutParties'])] + $fields;
    }

    /** @return array{errorCode: string, errorMessage: string} */
    private static function failure(OabGaps $gaps): array
    {
        return ['errorCode' => self::OAB_RERUN_FAILED, 'errorMessage' => trim(self::OAB_RERUN_FAILURE.' '.$gaps->withoutPartiesMessage())];
    }

    /**
     * Falha da fonte na releitura semanal: fica visível na busca (o resultado e a situação não mudam) e `lastSyncAt` não
     * avança, então a próxima releitura procura de novo o mesmo período, sem perder processos. O aviso dos processos sem as
     * duas partes continua junto.
     */
    private function markOabRerunFailure(LawsuitMonitor $row): void
    {
        try {
            Ctx::runAsTenant($row->tenantId, fn () => LawsuitMonitor::query()->where('id', $row->id)->where('tenantId', $row->tenantId)
                ->where('searchAttempt', $row->searchAttempt)->whereNull('pausedAt')->whereIn('status', ['FOUND', 'NOT_FOUND', 'LINKED'])
                ->where(static fn ($w) => $w->whereNull('errorCode')->orWhere('errorCode', '<>', OabGaps::PARTIAL))
                ->update(self::failure(OabGaps::of(['withoutParties' => $row->withoutParties]))));
        } catch (Throwable $error) {
            Log::warning("Falha da releitura OAB {$row->id} não registrada: ".$error::class);
        }
    }
}
