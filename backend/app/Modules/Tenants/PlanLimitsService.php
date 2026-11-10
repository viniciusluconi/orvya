<?php

namespace App\Modules\Tenants;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Money;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\Membership;
use App\Models\MonitoringTarget;
use App\Models\ProcessMonitoring;
use App\Models\PublicationSearch;
use App\Models\Tenant;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use stdClass;
use Throwable;

/**
 * Limites efetivos do plano (com override do Super Admin em Tenant.customLimits) e consumo.
 *
 * Métodos que no original recebem `tx` usam a transação ambiente: chame-os dentro de `Db::tx`.
 */
class PlanLimitsService
{
    public function __construct(private AuditService $audit) {}

    private static function period(): string
    {
        return gmdate('Y-m');
    }

    /** @return array{planCode: ?string, planName: ?string, features: mixed, maxUsers: int|float, storageBytes: int|float, monitoredLawsuits: int|float, publicationNames: int|float, maxSignatureSends: int|float} */
    public function limits(?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();

        return $this->limitsFor(Tenant::admin()->with('subscription.plan')->find($tenantId));
    }

    private function limitsFor(?Tenant $t): array
    {
        $plan = $t?->subscription?->plan;
        $custom = $t?->customLimits;
        $custom = is_array($custom) ? $custom : [];
        $pick = static function (string $key, mixed $base) use ($custom) {
            $override = $custom[$key] ?? null;
            if (is_array($override) && (! Js::truthy($override['expiresAt'] ?? null) || self::future($override['expiresAt']))) {
                return Js::number($override['value'] ?? 0);
            }

            return Js::number($base);
        };

        return [
            'planCode' => $plan?->code,
            'planName' => $plan?->name,
            'features' => $plan?->features ?? new stdClass,
            'maxUsers' => $pick('maxUsers', $plan?->maxUsers ?? 1),
            'storageBytes' => $pick('storageBytes', $plan?->storageBytes ?? 1024 ** 3),
            'monitoredLawsuits' => (int) max(0, floor($pick('monitoredLawsuits', $plan?->monitoredLawsuits ?? 0))),
            'publicationNames' => $pick('publicationNames', $plan?->publicationNames ?? 0),
            'maxSignatureSends' => $pick('maxSignatureSends', $plan?->maxSignatureSends ?? -1),
        ];
    }

    private static function future(mixed $value): bool
    {
        try {
            return Carbon::parse((string) $value)->gt(Carbon::now());
        } catch (Throwable) {
            return false;
        }
    }

    /** @param list<string> $ids @return array<string, int> */
    private function requestedMonitorCounts(array $ids): array
    {
        if ($ids === []) {
            return [];
        }
        $rows = Db::admin()->select(<<<'SQL'
            SELECT pm."tenantId", count(DISTINCT pm.id)::int "count" FROM "ProcessMonitoring" pm
            JOIN "MonitoringTarget" t ON t."monitoringId" = pm.id AND t."tenantId" = pm."tenantId"
            JOIN "Matter" m ON m.id = t."matterId" AND m."tenantId" = t."tenantId" AND m."deletedAt" IS NULL AND m.status = 'ACTIVE'
            LEFT JOIN "MatterInstance" i ON i.id = t."instanceId" AND i."tenantId" = t."tenantId"
            WHERE pm."tenantId" = ANY(?::text[]) AND pm.requested AND (t."instanceId" IS NULL OR i.id IS NOT NULL)
            GROUP BY pm."tenantId"
            SQL, [Db::arrayParam($ids)]);
        $out = [];
        foreach ($rows as $row) {
            $out[$row->tenantId] = (int) $row->count;
        }

        return $out;
    }

    /** @return array{users: int, storageBytes: int|float, monitoredLawsuits: int, suspendedMonitorings: int, publicationNames: int} */
    public function usage(?string $tenantId = null, ?int $knownLimit = null): array
    {
        $tenantId ??= Ctx::tenantId();
        $users = Membership::admin()->where('tenantId', $tenantId)->where('isCustomerPortal', false)->whereIn('status', ['ACTIVE', 'INVITED'])->count();
        $tenant = Tenant::admin()->where('id', $tenantId)->first(['storageUsedBytes']);
        $monitors = $this->requestedMonitorCounts([$tenantId]);
        $publicationNames = PublicationSearch::admin()->where('tenantId', $tenantId)->where('isActive', true)->count();
        $limit = $knownLimit ?? $this->limits($tenantId)['monitoredLawsuits'];
        $requested = $monitors[$tenantId] ?? 0;

        return [
            'users' => $users,
            'storageBytes' => Js::number($tenant?->storageUsedBytes ?? 0),
            'monitoredLawsuits' => min($requested, $limit),
            'suspendedMonitorings' => max(0, $requested - $limit),
            'publicationNames' => $publicationNames,
        ];
    }

    /** @return array{limits: array<string, mixed>, usage: array<string, mixed>} */
    public function summary(?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();
        $limits = $this->limits($tenantId);

        return ['limits' => $limits, 'usage' => $this->usage($tenantId, $limits['monitoredLawsuits'])];
    }

    /**
     * Três consultas agregadas por lote; a leitura nunca altera o estado do monitoramento.
     *
     * @param iterable<Tenant> $tenants com subscription.plan carregado
     * @return array<string, array{limits: array<string, mixed>, usage: array<string, mixed>}> por id do escritório
     */
    public function summaries(iterable $tenants): array
    {
        $list = is_array($tenants) ? array_values($tenants) : [...$tenants];
        $result = [];
        foreach (array_chunk($list, 500) as $batch) {
            $ids = array_map(static fn ($t) => $t->id, $batch);
            $users = Membership::admin()->select('tenantId', Database::raw('count(*) as n'))->whereIn('tenantId', $ids)->where('isCustomerPortal', false)->whereIn('status', ['ACTIVE', 'INVITED'])->groupBy('tenantId')->pluck('n', 'tenantId')->all();
            $monitors = $this->requestedMonitorCounts($ids);
            $publicationNames = PublicationSearch::admin()->select('tenantId', Database::raw('count(*) as n'))->whereIn('tenantId', $ids)->where('isActive', true)->groupBy('tenantId')->pluck('n', 'tenantId')->all();
            foreach ($batch as $tenant) {
                $limits = $this->limitsFor($tenant);
                $requested = $monitors[$tenant->id] ?? 0;
                $result[$tenant->id] = [
                    'limits' => $limits,
                    'usage' => [
                        'users' => (int) ($users[$tenant->id] ?? 0),
                        'storageBytes' => Js::number($tenant->storageUsedBytes),
                        'monitoredLawsuits' => min($requested, $limits['monitoredLawsuits']),
                        'suspendedMonitorings' => max(0, $requested - $limits['monitoredLawsuits']),
                        'publicationNames' => (int) ($publicationNames[$tenant->id] ?? 0),
                    ],
                ];
            }
        }

        return $result;
    }

    /** Lança 402 PLAN_LIMIT_REACHED se `amount` adicional exceder o limite. */
    public function assert(string $key, int|float $amount = 1, ?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();
        $limits = $this->limits($tenantId);
        $usage = $this->usage($tenantId);
        $used = Js::number(($key === 'maxUsers' ? $usage['users'] : ($usage[$key] ?? 0)) ?? 0);
        $max = Js::number($limits[$key] ?? 0);
        if ($used + $amount > $max) {
            throw Errors::planLimit(details: ['limit' => $key, 'used' => $used, 'max' => $max, 'remaining' => max(0, $max - $used)]);
        }

        return ['used' => $used, 'max' => $max, 'remaining' => $max - $used - $amount];
    }

    /** Debita contadores mensais (mensagens de WhatsApp). */
    public function consume(string $metric, int $amount = 1, ?string $tenantId = null): void
    {
        $tenantId ??= Ctx::tenantId();
        Db::admin()->statement(
            'INSERT INTO "TenantUsageCounter" ("tenantId", metric, period, value, "updatedAt") VALUES (?, ?, ?, ?, ?)
             ON CONFLICT ("tenantId", metric, period) DO UPDATE SET value = "TenantUsageCounter".value + EXCLUDED.value, "updatedAt" = EXCLUDED."updatedAt"',
            [$tenantId, $metric, self::period(), $amount, Carbon::now()->format('Y-m-d H:i:s.v')],
        );
    }

    private function monitoringLock(string $tenantId): void
    {
        Db::app()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [$tenantId.':monitoring-quota']);
    }

    /** Reconcilia a cota de monitoramento do escritório. Chamar dentro de `Db::tx` do próprio escritório. */
    public function reconcileMonitoring(string $tenantId): array
    {
        $this->monitoringLock($tenantId);
        Db::app()->delete(<<<'SQL'
            DELETE FROM "MonitoringTarget" t WHERE t."tenantId" = ? AND
              (NOT EXISTS (SELECT 1 FROM "Matter" m WHERE m.id = t."matterId" AND m."tenantId" = t."tenantId" AND m."deletedAt" IS NULL AND m.status = 'ACTIVE')
               OR (t."instanceId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "MatterInstance" i WHERE i.id = t."instanceId" AND i."tenantId" = t."tenantId")))
            SQL, [$tenantId]);
        ProcessMonitoring::query()->where('tenantId', $tenantId)->where('requested', true)->whereDoesntHave('targets')
            ->update(['requested' => false, 'suspended' => false, 'generation' => Database::raw('"generation" + 1')]);
        $limit = $this->limits($tenantId)['monitoredLawsuits'];
        $rows = ProcessMonitoring::query()->where('tenantId', $tenantId)->where('requested', true)->orderBy('enabledAt')->orderBy('id')->get(['id', 'suspended']);
        $suspend = [];
        $resume = [];
        foreach ($rows as $index => $row) {
            if ($index >= $limit && ! $row->suspended) {
                $suspend[] = $row->id;
            }
            if ($index < $limit && $row->suspended) {
                $resume[] = $row->id;
            }
        }
        if ($suspend !== []) {
            ProcessMonitoring::query()->where('tenantId', $tenantId)->whereIn('id', $suspend)
                ->update(['suspended' => true, 'generation' => Database::raw('"generation" + 1')]);
        }
        if ($resume !== []) {
            ProcessMonitoring::query()->where('tenantId', $tenantId)->whereIn('id', $resume)
                ->update(['suspended' => false, 'generation' => Database::raw('"generation" + 1'), 'nextAttemptAt' => Carbon::now()]);
        }
        if ($suspend !== [] || $resume !== []) {
            $this->audit->log([
                'action' => 'monitoring.capacity', 'entity' => 'Tenant', 'entityId' => $tenantId, 'tenantId' => $tenantId,
                'after' => ['limit' => $limit, 'suspended' => count($suspend), 'resumed' => count($resume)],
            ], 'pgsql');
        }
        // Atualizações em massa mantêm esta rotina limitada mesmo em planos com milhares de processos.
        Db::app()->update(<<<'SQL'
            UPDATE "Matter" m SET "isMonitored" = true, "monitorStatus" = state.status FROM (
              SELECT t."matterId", CASE WHEN pm.suspended THEN 'SUSPENDED' WHEN pm."lastError" IS NOT NULL THEN 'FAILED' WHEN pm.initialized AND t.initialized THEN 'LINKED' ELSE 'PENDING' END status
              FROM "MonitoringTarget" t JOIN "ProcessMonitoring" pm ON pm.id = t."monitoringId" AND pm."tenantId" = t."tenantId"
              WHERE t."tenantId" = ? AND t."instanceId" IS NULL AND pm.requested
            ) state WHERE m.id = state."matterId" AND m."tenantId" = ? AND (NOT m."isMonitored" OR m."monitorStatus" IS DISTINCT FROM state.status)
            SQL, [$tenantId, $tenantId]);
        Db::app()->update(<<<'SQL'
            UPDATE "MatterInstance" i SET "isMonitored" = true, status = state.status FROM (
              SELECT t."instanceId", CASE WHEN pm.suspended THEN 'SUSPENDED' ELSE 'ACTIVE' END status
              FROM "MonitoringTarget" t JOIN "ProcessMonitoring" pm ON pm.id = t."monitoringId" AND pm."tenantId" = t."tenantId"
              WHERE t."tenantId" = ? AND t."instanceId" IS NOT NULL AND pm.requested
            ) state WHERE i.id = state."instanceId" AND i."tenantId" = ? AND (NOT i."isMonitored" OR i.status IS DISTINCT FROM state.status)
            SQL, [$tenantId, $tenantId]);
        Db::app()->update('UPDATE "Matter" m SET "isMonitored" = false, "monitorStatus" = NULL WHERE m."tenantId" = ? AND m."isMonitored" = true AND NOT EXISTS (SELECT 1 FROM "MonitoringTarget" t WHERE t."tenantId" = m."tenantId" AND t."matterId" = m.id AND t."instanceId" IS NULL)', [$tenantId]);
        Db::app()->update('UPDATE "MatterInstance" i SET "isMonitored" = false, status = CASE WHEN i.status = \'SUSPENDED\' THEN \'ACTIVE\' ELSE i.status END WHERE i."tenantId" = ? AND i."isMonitored" = true AND NOT EXISTS (SELECT 1 FROM "MonitoringTarget" t WHERE t."tenantId" = i."tenantId" AND t."instanceId" = i.id)', [$tenantId]);
        $requested = $rows->count();

        return [
            'limit' => $limit,
            'active' => min($limit, $requested),
            'suspended' => max(0, $requested - $limit),
            'available' => max(0, $limit - $requested),
        ];
    }

    /** Cota para telas e polling: sem lock nem escrita, a reconciliação fica com as escritas e a rodada do cron. */
    public function monitoringQuotaView(?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();
        $limit = $this->limits($tenantId)['monitoredLawsuits'];
        $requested = $this->requestedMonitorCounts([$tenantId])[$tenantId] ?? 0;

        return [
            'limit' => $limit,
            'active' => min($limit, $requested),
            'suspended' => max(0, $requested - $limit),
            'available' => max(0, $limit - $requested),
        ];
    }

    public function monitoringQuota(?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();

        // O bloqueio e as escritas ficam na conexão do escritório; a leitura dos limites segue pela administrativa.
        return Ctx::runAsTenant($tenantId, fn () => Db::tx(fn () => $this->reconcileMonitoring($tenantId)));
    }

    /**
     * Liga o monitoramento de um processo ou instância. Chamar dentro de `Db::tx`.
     *
     * @param array{matterId: string, instanceId?: ?string, cnjNumber: string} $target
     */
    public function activateMonitoring(array $target, bool $automatic = false): bool
    {
        $tenantId = Ctx::tenantId();
        $quota = $this->reconcileMonitoring($tenantId);
        $eligible = Matter::query()->where('id', $target['matterId'])->where('tenantId', $tenantId)->where('type', 'LAWSUIT')->where('status', 'ACTIVE')->whereNull('deletedAt')->first(['id']);
        if (! $eligible) {
            if ($automatic) {
                return false;
            }
            throw Errors::rule('MONITORING_INELIGIBLE', 'Somente processos judiciais ativos podem ser monitorados.');
        }
        $instanceId = $target['instanceId'] ?? null;
        if (Js::truthy($instanceId) && ! MatterInstance::query()->where('id', $instanceId)->where('tenantId', $tenantId)->where('matterId', $target['matterId'])->first()) {
            throw Errors::notFound('Instância não encontrada.');
        }
        $cnjNumber = Validators::onlyDigits($target['cnjNumber']);
        if (! Validators::isValidCnj($cnjNumber)) {
            throw Errors::field('cnjNumber', 'Número CNJ inválido para monitoramento.');
        }
        $previous = ProcessMonitoring::query()->where('tenantId', $tenantId)->where('cnjNumber', $cnjNumber)->first();
        if ($automatic && $previous?->requested && $previous->suspended) {
            return false;
        }
        if (! $previous?->requested && $quota['available'] === 0) {
            if ($automatic) {
                return false;
            }
            throw Errors::planLimit('Não há vagas de monitoramento disponíveis neste plano.', $quota);
        }
        $targetKey = Js::truthy($instanceId) ? 'instance:'.$instanceId : 'matter:'.$target['matterId'];
        $current = MonitoringTarget::query()->where('tenantId', $tenantId)->where('targetKey', $targetKey)->first();
        if ($previous?->requested && $current?->monitoringId === $previous->id && ! Js::truthy($previous->lastError)) {
            return true;
        }
        $now = Carbon::now()->format('Y-m-d H:i:s.v');
        [$set, $bindings] = $previous?->requested
            ? ['"nextAttemptAt" = ?, "lastError" = NULL, generation = "ProcessMonitoring".generation + 1', [$now]]
            : ['requested = true, suspended = false, "enabledAt" = ?, "nextAttemptAt" = ?, generation = "ProcessMonitoring".generation + 1', [$now, $now]];
        $monitoring = Db::app()->selectOne(
            "INSERT INTO \"ProcessMonitoring\" (id, \"tenantId\", \"cnjNumber\") VALUES (?, ?, ?)
             ON CONFLICT (\"tenantId\", \"cnjNumber\") DO UPDATE SET $set RETURNING id",
            [Cuid::generate(), $tenantId, $cnjNumber, ...$bindings],
        );
        $update = ['monitoringId' => $monitoring->id] + ($current?->monitoringId !== $monitoring->id ? ['initialized' => false] : []);
        MonitoringTarget::upsertOne(
            ['tenantId' => $tenantId, 'targetKey' => $targetKey],
            ['monitoringId' => $monitoring->id, 'matterId' => $target['matterId'], 'instanceId' => $instanceId ?? null],
            $update,
            'pgsql',
        );
        if ($current && $current->monitoringId !== $monitoring->id) {
            $this->reconcileMonitoring($tenantId);
        }

        return true;
    }

    /** Chamar dentro de `Db::tx`. */
    public function deactivateMonitoring(string $matterId, ?string $instanceId = null): void
    {
        $tenantId = Ctx::tenantId();
        $this->monitoringLock($tenantId);
        $query = MonitoringTarget::query()->where('tenantId', $tenantId)->where('matterId', $matterId);
        if (Js::truthy($instanceId)) {
            $query->where('instanceId', $instanceId);
        }
        $query->delete();
        $this->reconcileMonitoring($tenantId);
    }

    /**
     * Reserva antes do envio: o incremento só acontece se couber no limite, na mesma instrução, então N uploads
     * simultâneos não passam juntos pela conferência. Devolva com `addStorage(-bytes)` se o envio falhar.
     */
    public function reserveStorage(int|float $bytes, ?string $tenantId = null): void
    {
        $tenantId ??= Ctx::tenantId();
        $amount = (int) Money::round((float) $bytes);
        if ($amount <= 0) {
            return;
        }
        $max = $this->limits($tenantId)['storageBytes'];
        $count = Tenant::admin()->where('id', $tenantId)->where('storageUsedBytes', '<=', (int) $max - $amount)->increment('storageUsedBytes', $amount);
        if ($count) {
            return;
        }
        $used = $this->usage($tenantId, 0)['storageBytes'];
        throw Errors::planLimit(details: ['limit' => 'storageBytes', 'used' => $used, 'max' => $max, 'remaining' => max(0, $max - $used)]);
    }

    public function addStorage(int|float $bytes, ?string $tenantId = null): void
    {
        $tenantId ??= Ctx::tenantId();
        if (! Tenant::admin()->where('id', $tenantId)->increment('storageUsedBytes', (int) Money::round((float) $bytes))) {
            throw (new ModelNotFoundException)->setModel(Tenant::class, [$tenantId]);
        }
    }
}
