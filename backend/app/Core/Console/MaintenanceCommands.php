<?php

namespace App\Core\Console;

use App\Core\Database\Db;
use App\Core\Support\MemberRemoval;
use App\Models\ProcessMonitoring;
use App\Modules\Install\InstallService;
use App\Modules\Monitors\MonitorsService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use RuntimeException;
use Throwable;

/**
 * Comandos operacionais do CLI original (cli.ts): monitoring:verify, monitoring:round,
 * monitoring:recover-alerts e install:token. Migrations e RLS ficam em orvya:migrate e orvya:rls.
 */
class MaintenanceCommands extends Command
{
    protected $signature = 'orvya:cli
        {cmd : monitoring:verify | monitoring:round | monitoring:recover-alerts | publications:recipients | install:token}
        {args?* : tenantId (round) ou as três datas de recover-alerts}
        {--apply : executa de fato (round, recover-alerts e recipients); sem a opção, apenas simula}
        {--rotate : gera um novo token de instalação}';

    protected $description = 'Comandos operacionais do Orvya (equivalentes ao CLI da aplicação original)';

    public function handle(): int
    {
        try {
            return match ($this->argument('cmd')) {
                'monitoring:verify' => $this->verify(),
                'monitoring:round' => $this->round(),
                'monitoring:recover-alerts' => $this->recover(),
                'publications:recipients' => $this->recipients(),
                'install:token' => $this->installToken(),
                default => $this->usage(),
            };
        } catch (Throwable $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }
    }

    private function usage(): int
    {
        $this->error('Comandos: monitoring:verify | monitoring:round [tenantId] [--apply] | monitoring:recover-alerts <gravados desde> <gravados até> <ocorridos desde> [--apply] | publications:recipients [--apply] | install:token [--rotate]');

        return self::FAILURE;
    }

    /** Confere e reconcilia as cotas de monitoramento de todos os escritórios. */
    private function verify(): int
    {
        $limits = app(PlanLimitsService::class);
        $offices = ProcessMonitoring::admin()->distinct()->pluck('tenantId');
        $total = ['offices' => $offices->count(), 'active' => 0, 'suspended' => 0, 'available' => 0];
        foreach ($offices as $tenantId) {
            $quota = $limits->monitoringQuota($tenantId);
            $total['active'] += $quota['active'];
            $total['suspended'] += $quota['suspended'];
            $total['available'] += $quota['available'];
        }
        $invalid = (int) Db::admin()->selectOne(<<<'SQL'
            SELECT count(*)::int AS count FROM "ProcessMonitoring" pm
            WHERE pm.requested AND (pm."cnjNumber" !~ '^[0-9]{20}$' OR NOT EXISTS (
              SELECT 1 FROM "MonitoringTarget" t WHERE t."monitoringId" = pm.id AND t."tenantId" = pm."tenantId"))
        SQL)->count;
        if ($invalid > 0) {
            throw new RuntimeException('A consolidação dos monitoramentos contém registros inválidos.');
        }
        $this->line('Cotas de monitoramento conferidas: '.json_encode($total));

        return self::SUCCESS;
    }

    /** Pesquisas de publicações que ficaram sem ninguém para avisar: passam a um administrador do escritório. */
    private function recipients(): int
    {
        $apply = (bool) $this->option('apply');
        $offices = MemberRemoval::unattendedPublicationSearches()->selectRaw('"tenantId", count(*) AS n')->groupBy('tenantId')->toBase()->pluck('n', 'tenantId');
        $fixed = 0;
        foreach ($apply ? $offices->keys() : [] as $tenantId) {
            $fixed += MemberRemoval::handOverPublicationSearches((string) $tenantId);
        }
        $this->line(($apply ? 'Pesquisas passadas a um administrador: ' : 'Simulação (use --apply): ').json_encode(['escritorios' => $offices->count(), 'pesquisas' => (int) $offices->sum()] + ($apply ? ['corrigidas' => $fixed] : [])));

        return self::SUCCESS;
    }

    private function round(): int
    {
        $tenants = $this->argument('args') ?? [];
        if (count($tenants) > 1) {
            throw new RuntimeException('Uso: monitoring:round [tenantId] [--apply]');
        }
        $apply = (bool) $this->option('apply');
        $result = app(MonitorsService::class)->requestMonitoringRound($tenants[0] ?? null, $apply);
        $this->line(($apply ? 'Rodada solicitada: ' : 'Simulação (use --apply): ').json_encode($result, JSON_UNESCAPED_UNICODE));

        return self::SUCCESS;
    }

    private function recover(): int
    {
        $dates = $this->argument('args') ?? [];
        try {
            [$createdFrom, $createdTo, $occurredSince] = array_map(static fn ($d) => Carbon::parse($d)->utc(), array_pad($dates, 3, null));
        } catch (Throwable) {
            $createdFrom = null;
        }
        if (count($dates) !== 3 || $createdFrom === null) {
            throw new RuntimeException('Uso: monitoring:recover-alerts <gravados desde> <gravados até> <ocorridos desde> [--apply]');
        }
        $apply = (bool) $this->option('apply');
        $result = app(MonitorsService::class)->recoverMovementAlerts($createdFrom, $createdTo, $occurredSince, $apply);
        $this->line(($apply ? 'Alertas recuperados: ' : 'Simulação (use --apply): ').json_encode($result, JSON_UNESCAPED_UNICODE));

        return self::SUCCESS;
    }

    private function installToken(): int
    {
        $token = app(InstallService::class)->ensureToken((bool) $this->option('rotate'));
        if (! $token) {
            $this->line('Instalação já concluída ou token já existente (use --rotate).');
        }

        return self::SUCCESS;
    }
}
