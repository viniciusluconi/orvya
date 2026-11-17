<?php

namespace App\Modules\Activities;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\StorageService;
use App\Core\Shared\Dates;
use App\Core\Shared\Enums;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\Reports;
use App\Models\Activity;
use App\Models\ActivityAttachment;
use App\Models\Consultation;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Alerts\AlertMail;
use App\Modules\Alerts\AlertsService;
use App\Modules\Tenants\PlanLimitsService;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Jobs agendados das atividades. Os handlers recebem `now` opcional para testes com relógio simulado (activity-jobs.service.ts). */
class ActivityJobsService
{
    private const ALERT_BATCH = 500;

    public function __construct(
        private AlertsService $alerts,
        private MailService $mail,
        private AuditService $audit,
        private ActivitiesService $activities,
        private StorageService $storage,
        private PlanLimitsService $limits,
    ) {}

    private static function now(array $d): Carbon
    {
        return ! empty($d['now']) ? Carbon::parse($d['now'])->utc() : Carbon::now();
    }

    // Pontos de entrada dos crons, com o payload do job.

    public function recurrenceJob(array $d): array
    {
        return $this->recurrence(self::now($d), $d['tenantId'] ?? null);
    }

    public function overdueJob(array $d): array
    {
        return $this->overdue(self::now($d), $d['tenantId'] ?? null);
    }

    public function internalAlertsJob(array $d): array
    {
        return $this->internalAlerts(self::now($d), $d['tenantId'] ?? null);
    }

    public function dailyDigestJob(array $d): array
    {
        return $this->dailyDigest(self::now($d), $d['tenantId'] ?? null);
    }

    public function purgeJob(array $d): array
    {
        return $this->purge(self::now($d), $d['tenantId'] ?? null);
    }

    /** @return list<string> */
    protected function activeTenants(?string $only): array
    {
        return Tenant::admin()->whereNull('deletedAt')->when($only, static fn ($q) => $q->where('id', $only))->pluck('id')->all();
    }

    /** Isola cada escritório: a falha de um não aborta o cron global (attempts: 1) e fica no resultado do job. */
    private function eachTenant(string $job, ?string $onlyTenant, callable $run): int
    {
        $failed = 0;
        foreach ($this->activeTenants($onlyTenant) as $tenantId) {
            try {
                $run($tenantId);
            } catch (Throwable $error) {
                $failed++;
                Log::error("$job: falha no escritório $tenantId: ".$error->getMessage());
            }
        }

        return $failed;
    }

    /** Inclui os membros da equipe responsável, para avisar quem responde pela atividade. @return list<string> */
    private static function responsibleOf(Activity $a): array
    {
        if ($a->responsibleId) {
            return [$a->responsibleId];
        }

        return $a->responsibleTeam ? $a->responsibleTeam->members->pluck('userId')->all() : [];
    }

    private const RESPONSIBLE_TEAM = ['participants:activityId,userId', 'responsibleTeam:id', 'responsibleTeam.members:teamId,userId'];

    /** Materializa ocorrências de séries recorrentes (janela de 90 dias). */
    public function recurrence(Carbon $now, ?string $onlyTenant = null): array
    {
        $today = ActivityUtils::spToday($now);
        $created = 0;
        $failed = $this->eachTenant('activities.recurrence', $onlyTenant, function (string $tenantId) use ($today, &$created) {
            $roots = Activity::admin()->where('tenantId', $tenantId)->whereNull('deletedAt')->whereNull('recurrenceParentId')->whereNotNull('recurrenceRule')
                ->where(static fn ($w) => $w->whereNull('recurrenceUntil')->orWhere('recurrenceUntil', '>=', ActivityUtils::pureDate($today)))
                ->pluck('id');
            foreach ($roots as $id) {
                $created += Ctx::runAsTenant($tenantId, fn () => $this->activities->materialize($id, $tenantId));
            }
        });

        return ['created' => $created, 'failed' => $failed];
    }

    /** Alerta "Tarefas atrasadas" para cada responsável com atividades em aberto vencidas. */
    public function overdue(Carbon $now, ?string $onlyTenant = null): array
    {
        $today = ActivityUtils::pureDate(ActivityUtils::spToday($now));
        $notified = 0;
        $failed = $this->eachTenant('activities.overdue', $onlyTenant, function (string $tenantId) use ($today, &$notified) {
            $groups = Activity::admin()->where('tenantId', $tenantId)->whereNull('deletedAt')->where('status', 'OPEN')->where('dueDate', '<', $today)
                ->select('responsibleId', 'responsibleTeamId', Database::raw('count(*) as n'))->groupBy('responsibleId', 'responsibleTeamId')->toBase()->get();
            if ($groups->isEmpty()) {
                return;
            }
            // Atividades de equipe contam para cada membro.
            $teamIds = $groups->pluck('responsibleTeamId')->filter()->values()->all();
            $teamMembers = $teamIds ? TeamMember::admin()->where('tenantId', $tenantId)->whereIn('teamId', $teamIds)->get(['teamId', 'userId']) : collect();
            $byUser = [];
            foreach ($groups as $g) {
                $users = $g->responsibleId ? [$g->responsibleId] : $teamMembers->where('teamId', $g->responsibleTeamId)->pluck('userId')->all();
                foreach ($users as $u) {
                    $byUser[$u] = ($byUser[$u] ?? 0) + (int) $g->n;
                }
            }
            $active = Membership::admin()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->whereIn('userId', array_keys($byUser))->pluck('userId')->flip();
            foreach ($byUser as $userId => $n) {
                if (! isset($active[$userId])) {
                    continue;
                }
                $this->alerts->notify((string) $userId, [
                    'tenantId' => $tenantId,
                    'category' => 'TASK',
                    'title' => 'Tarefas atrasadas',
                    'body' => $n === 1 ? 'Você possui 1 atividade atrasada.' : "Você possui $n atividades atrasadas.",
                    'link' => '/app/calendar?status=OVERDUE&view=list',
                    // Preferência própria (Meu perfil › Notificações › Tarefas atrasadas), e não a de tarefas delegadas.
                    // O e-mail só sai para quem escolheu recebê-lo (NotificationPrefs::EMAIL_OPT_IN_KEYS).
                    'prefKey' => 'overdueTasks',
                    'email' => true,
                    // O e-mail lista as atrasadas (AlertMail): as em aberto com data anterior a hoje.
                    'overdueBefore' => $today->format('Y-m-d'),
                ]);
                $notified++;
            }
        });

        return ['notified' => $notified, 'failed' => $failed];
    }

    /** Filtro das linhas pendentes de alerta. */
    private static function pendingWhere(?string $onlyTenant): Closure
    {
        return static function ($q) use ($onlyTenant) {
            if ($onlyTenant) {
                $q->where('tenantId', $onlyTenant);
            }
            $q->whereNull('deletedAt')->where('status', 'OPEN')->whereNotNull('alertAmount')->whereNull('alertSentAt');
        };
    }

    /**
     * Alertas internos de antecedência (alertAmount HOURS/DAYS antes do início ou da data).
     * `alertAt` é filtrado no banco: linhas futuras nunca ocupam o lote de quem já venceu.
     */
    public function internalAlerts(Carbon $now, ?string $onlyTenant = null): array
    {
        $floor = $now->copy()->subHour();
        $today = ActivityUtils::pureDate(ActivityUtils::spToday($now));
        $pending = self::pendingWhere($onlyTenant);
        // Evento já passado não gera aviso. Sai do índice para a varredura não crescer com linhas antigas;
        // uma edição da data recalcula `alertAt`.
        Activity::admin()->where($pending)->where('alertAt', '<=', $now)
            ->where(static fn ($w) => $w->where('startAt', '<', $floor)->orWhere(static fn ($o) => $o->whereNull('startAt')->where('dueDate', '<', $today)))
            ->update(['alertAt' => null]);
        $upcoming = static fn ($w) => $w->where('startAt', '>=', $floor)->orWhere(static fn ($o) => $o->whereNull('startAt')->where('dueDate', '>=', $today));
        $this->reconcileAlertAt(static fn ($q) => $q->where($pending)->where($upcoming)->whereNull('alertAt'));
        $sent = 0;
        $failed = 0;
        $cursor = null;
        for (; ;) {
            $query = Activity::admin()->where($pending)->where('alertAt', '<=', $now)->where($upcoming)->with(self::RESPONSIBLE_TEAM);
            if ($cursor) {
                $query->where(static fn ($w) => $w->where('alertAt', '>', $cursor['alertAt'])->orWhere(static fn ($o) => $o->where('alertAt', $cursor['alertAt'])->where('id', '>', $cursor['id'])));
            }
            $rows = $query->orderBy('alertAt')->orderBy('id')->limit(self::ALERT_BATCH)->get();
            foreach ($rows as $a) {
                try {
                    if ($this->sendAlert($a, $now)) {
                        $sent++;
                    }
                } catch (Throwable $error) {
                    // Sem commit não há claim: a linha volta no próximo ciclo.
                    $failed++;
                    Log::error("activities.alerts: falha na atividade {$a->id}: ".$error->getMessage());
                }
            }
            if ($rows->count() < self::ALERT_BATCH) {
                break;
            }
            $last = $rows->last();
            $cursor = ['alertAt' => $last->alertAt, 'id' => $last->id];
        }

        return ['sent' => $sent, 'failed' => $failed];
    }

    /** Preenche linhas gravadas sem `alertAt` (código anterior durante o deploy, carga direta no banco). */
    private function reconcileAlertAt(callable $where): void
    {
        for (; ;) {
            $rows = Activity::admin()->where($where)->orderBy('id')->limit(self::ALERT_BATCH)->get(['id', 'startAt', 'dueDate', 'alertAmount', 'alertUnit']);
            foreach ($rows as $row) {
                Activity::admin()->where('id', $row->id)->whereNull('alertAt')->update(['alertAt' => ActivityUtils::computeAlertAt(['startAt' => $row->startAt, 'dueDate' => $row->dueDate, 'alertAmount' => $row->alertAmount, 'alertUnit' => $row->alertUnit])]);
            }
            if ($rows->count() < self::ALERT_BATCH) {
                return;
            }
        }
    }

    /**
     * Claim, alertas e e-mails na outbox entram no mesmo commit: reexecução não duplica e queda não perde.
     * `alertAt` no claim descarta o aviso se a data mudou depois da leitura. Fila e SSE só após o commit.
     */
    private function sendAlert(Activity $a, Carbon $now): bool
    {
        $when = $a->startAt ? Reports::fmtDateTime($a->startAt) : Reports::fmtDate($a->dueDate);
        $label = Enums::ACTIVITY_TYPE_LABEL[$a->type];
        $afterCommit = [];
        $claimed = Db::adminTx(function () use ($a, $now, $when, $label, &$afterCommit) {
            $claim = Activity::admin()->where('id', $a->id)->where('status', 'OPEN')->whereNull('deletedAt')->whereNull('alertSentAt')->where('alertAt', $a->alertAt)->update(['alertSentAt' => $now]);
            if (! $claim) {
                return false;
            }
            $this->alerts->notifyInTransaction(array_values(array_unique([...self::responsibleOf($a), ...$a->participants->pluck('userId')->all()])), [
                'tenantId' => $a->tenantId,
                'category' => ActivityUtils::ALERT_CATEGORY_OF[$a->type],
                'title' => "$label se aproximando: ".mb_substr($a->title, 0, 120),
                'body' => "$label em $when.",
                'link' => ActivityUtils::activityLink($a->id, $a->type),
                'prefKey' => ActivityUtils::PREF_KEY_OF[$a->type],
                'important' => $a->type === 'DEADLINE' || $a->type === 'HEARING',
                'email' => true,
                'activityId' => $a->id,
            ], 'admin', $afterCommit);

            return true;
        });
        foreach ($afterCommit as $after) {
            try {
                $after();
            } catch (Throwable $error) {
                Log::warning("activities.alerts: aviso pós-commit de {$a->id}: ".$error->getMessage());
            }
        }

        return $claimed;
    }

    /**
     * E-mail "Compromissos do dia" conforme notificationPrefs.dailyDigest (ALL_DAYS | BUSINESS_DAYS | NEVER), com cada
     * compromisso completo: horário, tipo, título, processo ou atendimento, responsável, envolvidos, local, sala virtual e
     * observações (`AlertMail::agendaEntries`). Compromisso que a pessoa não vê na Agenda (processo restrito) continua
     * contado, sem os detalhes.
     */
    public function dailyDigest(Carbon $now, ?string $onlyTenant = null): array
    {
        $todayIso = ActivityUtils::spToday($now);
        $today = ActivityUtils::pureDate($todayIso);
        $holidays = array_fill_keys(array_column(Dates::nationalHolidays((int) $today->format('Y')), 'date'), true);
        $businessDay = Dates::isBusinessDay($today, $holidays);
        $sent = 0;
        $failed = $this->eachTenant('alerts.dailyDigest', $onlyTenant, function (string $tenantId) use ($today, $todayIso, $businessDay, &$sent) {
            $tenantName = Tenant::admin()->where('id', $tenantId)->value('name');
            $acts = Activity::admin()->where('tenantId', $tenantId)->whereNull('deletedAt')->where('status', 'OPEN')->where('dueDate', $today)
                ->with(self::RESPONSIBLE_TEAM)->orderBy('allDay', 'desc')->orderByRaw('"startAt" ASC NULLS FIRST')->get();
            if ($acts->isEmpty()) {
                return;
            }
            $byUser = [];
            foreach ($acts as $a) {
                $a->setAttribute('participantIds', $a->participants->pluck('userId')->all());
                foreach (array_unique([...self::responsibleOf($a), ...$a->participants->pluck('userId')->all()]) as $u) {
                    $byUser[$u][] = $a;
                }
            }
            $members = Membership::admin()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->whereIn('userId', array_keys($byUser))
                ->with(['user:id,email,name,isActive', 'user.preferences'])->get();
            $lookups = null;
            foreach ($members as $m) {
                $prefs = $m->user->preferences?->notificationPrefs;
                $pref = (is_array($prefs) ? ($prefs['dailyDigest'] ?? null) : null) ?? 'BUSINESS_DAYS';
                if ($pref === 'NEVER' || $pref === 'NONE' || ! $m->user->isActive) {
                    continue;
                }
                if ($pref === 'BUSINESS_DAYS' && ! $businessDay) {
                    continue;
                }
                $list = $byUser[$m->userId] ?? [];
                $lookups ??= $this->agendaLookups($tenantId, $acts);
                $teams = TeamMember::admin()->where('tenantId', $tenantId)->where('userId', $m->userId)->pluck('teamId')->all();
                $visible = Activity::admin()->where('tenantId', $tenantId)->whereIn('id', array_map(static fn (Activity $a) => $a->id, $list))
                    ->where(ActivityUtils::visibleActivityWhere(MemberCtx::from($m, $teams)))->pluck('id')->all();
                $count = count($list);
                $date = Reports::fmtDate($today);
                $titles = array_map(static fn (Activity $a) => $a->title, array_values(array_filter($list, static fn (Activity $a) => in_array($a->id, $visible, true))));
                $summary = "Você tem $count compromisso".($count === 1 ? '' : 's').' hoje'.($titles !== [] ? ': '.implode(' · ', $titles) : '.');
                // Reexecução do cron (job stalled, sobreposição) reencontra a mesma linha da outbox.
                $out = $this->mail->persist([
                    'to' => $m->user->email,
                    'subject' => "Sua agenda de $date — Orvya",
                    'html' => MailTemplates::mailTemplate('alerts.dailyDigest', 'Seus compromissos do dia', '<p>Olá, '.MailTemplates::escapeHtml($m->user->name).".</p><p>Você tem <strong>$count compromisso".($count === 1 ? '' : 's')."</strong> em <strong>$date</strong> no escritório <strong>".MailTemplates::escapeHtml($tenantName ?? 'seu escritório').'</strong>:</p>'
                        .AlertMail::agendaEntries($list, $lookups, $visible)
                        .'<p style="margin:24px 0 0">Este resumo reflete a agenda no momento do envio; confira as atualizações no aplicativo.</p>', [
                            'label' => 'Abrir agenda',
                            'url' => rtrim((string) config('orvya.app_url'), '/').'/app/calendar',
                        ], ['preheader' => mb_strlen($summary) > 150 ? mb_substr($summary, 0, 149).'…' : $summary]),
                    'template' => 'alerts.dailyDigest',
                    'tenantId' => $tenantId,
                ], 'admin', "digest:$todayIso:$tenantId:{$m->userId}");
                $this->mail->enqueuePersisted($out);
                $sent++;
            }
        });

        return ['sent' => $sent, 'failed' => $failed];
    }

    /**
     * Nomes, equipes, processos e atendimentos dos compromissos do dia, lidos uma vez por escritório.
     *
     * @param  iterable<Activity>  $acts
     * @return array{names: array<string, string>, teams: array<string, string>, matters: array<string, array<string, mixed>>, consultations: array<string, string>}
     */
    private function agendaLookups(string $tenantId, iterable $acts): array
    {
        $users = [];
        $teams = [];
        $matters = [];
        $consultations = [];
        foreach ($acts as $a) {
            array_push($users, ...array_filter([$a->responsibleId, ...(array) $a->getAttribute('participantIds')]));
            $teams[] = $a->responsibleTeamId;
            $matters[] = $a->matterId;
            $consultations[] = $a->consultationId;
        }
        $ids = static fn (array $list) => array_values(array_unique(array_filter($list, Js::truthy(...))));
        $matterRows = $ids($matters) !== [] ? Matter::admin()->where('tenantId', $tenantId)->whereIn('id', $ids($matters))->get(['id', 'title', 'cnjNumber', 'recordNumber']) : collect();

        return [
            'names' => $ids($users) !== [] ? User::admin()->whereIn('id', $ids($users))->pluck('name', 'id')->all() : [],
            'teams' => $ids($teams) !== [] ? Team::admin()->where('tenantId', $tenantId)->whereIn('id', $ids($teams))->pluck('name', 'id')->all() : [],
            'matters' => $matterRows->mapWithKeys(static fn (Matter $m) => [$m->id => [
                'id' => $m->id, 'title' => (string) $m->title, 'cnj' => Js::truthy($m->cnjNumber) ? Validators::formatCnj($m->cnjNumber) : null, 'record' => null,
            ]])->all(),
            'consultations' => $ids($consultations) !== [] ? Consultation::admin()->where('tenantId', $tenantId)->whereIn('id', $ids($consultations))->pluck('subject', 'id')->all() : [],
        ];
    }

    /** Purga definitiva das atividades na lixeira há mais de 30 dias. */
    public function purge(Carbon $now, ?string $onlyTenant = null): array
    {
        $limit = $now->copy()->subMilliseconds(30 * 86400000);
        $where = static function ($q) use ($limit, $onlyTenant) {
            $q->where('deletedAt', '<', $limit);
            if ($onlyTenant) {
                $q->where('tenantId', $onlyTenant);
            }
        };
        $attachments = ActivityAttachment::admin()->whereHas('activity', $where)->get();
        $count = Activity::admin()->where($where)->delete();
        if ($count && $attachments->isNotEmpty()) {
            // Uma atividade restaurada concorrentemente não pode perder seus anexos.
            $retained = ActivityAttachment::admin()->whereIn('id', $attachments->pluck('id')->all())->pluck('id')->flip();
            foreach ($attachments as $file) {
                if (isset($retained[$file->id])) {
                    continue;
                }
                try {
                    $this->storage->remove($file->storageKey);
                    $this->limits->addStorage(-$file->sizeBytes, $file->tenantId);
                } catch (Throwable $error) {
                    Log::error('Falha ao remover anexo de atividade expurgada.', ['error' => $error->getMessage()]);
                }
            }
        }
        if ($count) {
            $this->audit->log(['action' => 'activity.trash.purge', 'entity' => 'Activity', 'after' => ['count' => $count, 'before' => Js::isoFromMs($limit->getTimestampMs())], 'tenantId' => $onlyTenant]);
        }

        return ['purged' => $count];
    }
}
