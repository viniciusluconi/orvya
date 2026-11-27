<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Services\EventsService;
use App\Core\Services\MailService;
use App\Core\Services\StorageService;
use App\Models\Activity;
use App\Models\Alert;
use App\Modules\Activities\ActivitiesService;
use App\Modules\Activities\ActivityJobsService;
use App\Modules\Alerts\AlertMail;
use App\Modules\Alerts\AlertsService;
use App\Modules\Alerts\PushService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use ReflectionMethod;
use RuntimeException;
use Tests\TestCase;

/** Falhas parciais e lotes dos crons de atividades, com banco real no lugar dos dublês (activity-alerts.test.ts). */
class ActivitiesJobsTest extends TestCase
{
    use ActivitiesHelpers;

    /** Um cron global percorreria todo o banco de testes; aqui ele enxerga só os escritórios do cenário. @param list<string> $tenants */
    private function jobsFor(array $tenants, ?AlertsService $alerts = null, ?ActivitiesService $activities = null): ActivityJobsService
    {
        return new class($tenants, $alerts ?? app(AlertsService::class), app(MailService::class), app(AuditService::class), $activities ?? app(ActivitiesService::class), app(StorageService::class), app(PlanLimitsService::class)) extends ActivityJobsService
        {
            /** @param list<string> $tenants */
            public function __construct(private array $tenants, AlertsService $alerts, MailService $mail, AuditService $audit, ActivitiesService $activities, StorageService $storage, PlanLimitsService $limits)
            {
                parent::__construct($alerts, $mail, $audit, $activities, $storage, $limits);
            }

            protected function activeTenants(?string $only): array
            {
                return $this->tenants;
            }
        };
    }

    /** @return array<string, mixed> */
    private function deadline(string $tenantId, string $userId, array $extra = []): array
    {
        return $extra + ['tenantId' => $tenantId, 'type' => 'DEADLINE', 'title' => 'Prazo', 'status' => 'OPEN', 'responsibleId' => $userId, 'createdById' => $userId, 'alertAmount' => 2, 'alertUnit' => 'DAYS', 'dueDate' => Carbon::parse($this->addDays($this->spToday(), 1).'T00:00:00Z'), 'alertAt' => Carbon::parse('2026-11-01T11:00:00.123Z')];
    }

    public function test_pagina_por_cursor_quando_todos_os_alertas_vencem_no_mesmo_instante(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        Activity::insertRows(array_fill(0, 501, $this->deadline($tenant->id, $user->id)), 'admin');
        $this->assertSame(['sent' => 501, 'failed' => 0], app(ActivityJobsService::class)->internalAlerts(Carbon::now(), $tenant->id));
        $this->assertSame(0, Activity::admin()->where('tenantId', $tenant->id)->whereNull('alertSentAt')->count());
        $this->assertSame(501, Alert::admin()->where('tenantId', $tenant->id)->count());
    }

    public function test_uma_linha_com_erro_nao_aborta_as_demais_nem_fica_marcada(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $bad = Activity::admin()->create($this->deadline($tenant->id, $user->id));
        $good = Activity::admin()->create($this->deadline($tenant->id, $user->id));
        $alerts = new class($bad->id, app(EventsService::class), app(MailService::class), app(AlertMail::class), app(PushService::class)) extends AlertsService
        {
            public function __construct(private string $failFor, EventsService $events, MailService $mail, AlertMail $alertMail, PushService $push)
            {
                parent::__construct($events, $mail, $alertMail, $push);
            }

            public function notifyInTransaction(array|string $userIds, array $input, string $connection, array &$afterCommit): int
            {
                if ($input['activityId'] === $this->failFor) {
                    throw new RuntimeException('falhou');
                }

                return parent::notifyInTransaction($userIds, $input, $connection, $afterCommit);
            }
        };
        $this->assertSame(['sent' => 1, 'failed' => 1], $this->jobsFor([$tenant->id], $alerts)->internalAlerts(Carbon::now(), $tenant->id));
        $this->assertNull(Activity::admin()->findOrFail($bad->id)->alertSentAt);
        $this->assertNotNull(Activity::admin()->findOrFail($good->id)->alertSentAt);
    }

    public function test_reexecucao_nao_envia_e_o_claim_confere_o_alert_at_lido(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $row = Activity::admin()->create($this->deadline($tenant->id, $user->id));
        $stale = Activity::admin()->with(['participants', 'responsibleTeam'])->findOrFail($row->id);
        Activity::admin()->where('id', $row->id)->update(['alertAt' => Carbon::parse('2026-11-02T11:00:00Z')]);
        $jobs = app(ActivityJobsService::class);
        $this->assertFalse((new ReflectionMethod($jobs, 'sendAlert'))->invoke($jobs, $stale, Carbon::now()));
        $this->assertNull(Activity::admin()->findOrFail($row->id)->alertSentAt);
        $this->assertSame(0, Alert::admin()->where('tenantId', $tenant->id)->count());
        // A linha atual segue pendente e só um envio acontece, mesmo reexecutando.
        $this->assertSame(['sent' => 1, 'failed' => 0], $jobs->internalAlerts(Carbon::now(), $tenant->id));
        $this->assertSame(['sent' => 0, 'failed' => 0], $jobs->internalAlerts(Carbon::now(), $tenant->id));
        $this->assertSame(1, Alert::admin()->where('tenantId', $tenant->id)->count());
    }

    public function test_fila_e_sse_so_depois_do_commit_e_falha_neles_nao_desfaz_o_envio(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $row = Activity::admin()->create($this->deadline($tenant->id, $user->id));
        $alerts = new class(app(EventsService::class), app(MailService::class), app(AlertMail::class), app(PushService::class)) extends AlertsService
        {
            /** @var list<int> */
            public array $levels = [];

            public function notifyInTransaction(array|string $userIds, array $input, string $connection, array &$afterCommit): int
            {
                $afterCommit[] = function () {
                    $this->levels[] = Db::admin()->transactionLevel();
                    throw new RuntimeException('fila fora');
                };

                return 1;
            }
        };
        $this->assertSame(['sent' => 1, 'failed' => 0], $this->jobsFor([$tenant->id], $alerts)->internalAlerts(Carbon::now(), $tenant->id));
        $this->assertSame([0], $alerts->levels);
        $this->assertNotNull(Activity::admin()->findOrFail($row->id)->alertSentAt);
    }

    public function test_recorrencia_falha_de_um_escritorio_nao_interrompe_o_seguinte(): void
    {
        ['user' => $userA, 'tenant' => $a] = $this->createTenantWithOwner();
        ['user' => $userB, 'tenant' => $b] = $this->createTenantWithOwner();
        foreach ([[$a, $userA], [$b, $userB]] as [$tenant, $user]) {
            Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'EVENT', 'title' => 'Série', 'startAt' => Carbon::now()->addDay(), 'recurrenceRule' => 'WEEKLY', 'responsibleId' => $user->id, 'createdById' => $user->id]);
        }
        $activities = $this->createMock(ActivitiesService::class);
        $activities->method('materialize')->willReturnCallback(static function (string $id, ?string $tenantId = null) use ($a) {
            if ($tenantId === $a->id) {
                throw new RuntimeException('falhou');
            }

            return 2;
        });
        $this->assertSame(['created' => 2, 'failed' => 1], $this->jobsFor([$a->id, $b->id], null, $activities)->recurrence(Carbon::now()));
    }

    public function test_atrasadas_falha_de_um_escritorio_nao_interrompe_o_seguinte(): void
    {
        ['user' => $userA, 'tenant' => $a] = $this->createTenantWithOwner();
        ['user' => $userB, 'tenant' => $b] = $this->createTenantWithOwner();
        foreach ([[$a, $userA], [$b, $userB]] as [$tenant, $user]) {
            Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'TASK', 'title' => 'Atrasada', 'dueDate' => Carbon::parse($this->addDays($this->spToday(), -2).'T00:00:00Z'), 'responsibleId' => $user->id, 'createdById' => $user->id]);
        }
        $alerts = $this->createMock(AlertsService::class);
        $alerts->method('notify')->willReturnCallback(static function ($userIds, array $input) use ($a) {
            if ($input['tenantId'] === $a->id) {
                throw new RuntimeException('falhou');
            }

            return 1;
        });
        $this->assertSame(['notified' => 1, 'failed' => 1], $this->jobsFor([$a->id, $b->id], $alerts)->overdue(Carbon::now()));
    }
}
