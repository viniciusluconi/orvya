<?php

namespace App\Modules\Activities;

use App\Core\Context\MemberCtx;
use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\StorageService;
use App\Core\Shared\Dates;
use App\Core\Shared\Enums;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\MemberRemoval;
use App\Core\Support\Reports;
use App\Models\Activity;
use App\Models\ActivityAttachment;
use App\Models\ActivitySeries;
use App\Models\Consultation;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Alerts\AlertMail;
use App\Modules\Alerts\AlertsService;
use App\Modules\Comments\Followers;
use App\Modules\Tenants\PlanLimitsService;
use Closure;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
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

    public function dailyReportJob(array $d): array
    {
        return $this->dailyReport(self::now($d), $d['tenantId'] ?? null);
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

    /** O primeiro de `$userIds` que o aviso da atividade alcança: entra no escritório e a vê. @param list<string> $userIds */
    public static function firstReachable(Activity $a, array $userIds): ?string
    {
        $members = MemberRemoval::activeMembers($a->tenantId)->whereIn('userId', $userIds)->get()->keyBy('userId');
        foreach ($userIds as $userId) {
            if (! isset($members[$userId])) {
                continue;
            }
            $teams = TeamMember::admin()->where('tenantId', $a->tenantId)->where('userId', $userId)->pluck('teamId')->all();
            if (Activity::admin()->where('tenantId', $a->tenantId)->where('id', $a->id)->where(ActivityUtils::visibleActivityWhere(MemberCtx::from($members[$userId], $teams)))->exists()) {
                return $userId;
            }
        }

        return null;
    }

    /**
     * Administrador avisado de cada atividade sem responsável ativo: o primeiro que a vê. A que nenhum deles vê fica com o
     * primeiro da ordem, para não se perder.
     *
     * @param  list<string>  $activityIds
     * @return array<string, string> administrador por atividade; vazio sem administrador ativo
     */
    private static function adminsFor(string $tenantId, array $activityIds): array
    {
        $admins = $activityIds === [] ? [] : MemberRemoval::activeAdmins($tenantId);
        $members = Membership::admin()->where('tenantId', $tenantId)->whereIn('userId', $admins)->get()->keyBy('userId');
        $teams = TeamMember::admin()->where('tenantId', $tenantId)->whereIn('userId', $admins)->get(['userId', 'teamId'])->groupBy('userId');
        $byActivity = [];
        foreach ($admins as $userId) {
            $rest = array_values(array_diff($activityIds, array_keys($byActivity)));
            if ($rest === []) {
                break;
            }
            $sees = MemberCtx::from($members[$userId], ($teams[$userId] ?? collect())->pluck('teamId')->all());
            $byActivity += array_fill_keys(Activity::admin()->where('tenantId', $tenantId)->whereIn('id', $rest)->where(ActivityUtils::visibleActivityWhere($sees))->pluck('id')->all(), $userId);
        }

        return $admins === [] ? [] : $byActivity + array_fill_keys($activityIds, $admins[0]);
    }

    /**
     * Quem recebe o lembrete da atividade. Prazo e audiência avisam também quem segue o processo ou o atendimento (o
     * aviso confere se a pessoa os vê).
     *
     * @return list<string>
     */
    public static function reminderRecipients(Activity $a): array
    {
        $followers = in_array($a->type, ['DEADLINE', 'HEARING'], true)
            ? [...Followers::ofMatter($a->tenantId, $a->matterId), ...Followers::ofConsultation($a->tenantId, $a->consultationId)]
            : [];

        return array_values(array_unique([...self::responsibleOf($a), ...$a->participants->pluck('userId')->all(), ...$followers]));
    }

    /** O lembrete de antecedência. @return array<string, mixed> */
    public static function reminder(Activity $a, string $note = ''): array
    {
        $when = $a->startAt ? Reports::fmtDateTime($a->startAt) : Reports::fmtDate($a->dueDate);
        $label = Enums::ACTIVITY_TYPE_LABEL[$a->type];

        return [
            'tenantId' => $a->tenantId,
            'category' => ActivityUtils::ALERT_CATEGORY_OF[$a->type],
            'title' => "$label se aproximando: ".mb_substr($a->title, 0, 120),
            'body' => "$label em $when.$note",
            'link' => ActivityUtils::activityLink($a->id, $a->type),
            'prefKey' => ActivityUtils::PREF_KEY_OF[$a->type],
            'important' => $a->type === 'DEADLINE' || $a->type === 'HEARING',
            'email' => true,
            'activityId' => $a->id,
        ];
    }

    private const RESPONSIBLE_TEAM = ['participants:activityId,userId', 'responsibleTeam:id', 'responsibleTeam.members:teamId,userId'];

    /** Materializa ocorrências de séries recorrentes (janela de 90 dias). */
    public function recurrence(Carbon $now, ?string $onlyTenant = null): array
    {
        $today = ActivityUtils::spToday($now);
        $created = 0;
        $failed = $this->eachTenant('activities.recurrence', $onlyTenant, function (string $tenantId) use ($today, &$created) {
            $open = static fn ($w) => $w->whereNull('recurrenceUntil')->orWhere('recurrenceUntil', '>=', ActivityUtils::pureDate($today));
            foreach (ActivitySeries::admin()->where('tenantId', $tenantId)->where($open)->pluck('id') as $id) {
                $created += $this->activities->continueSeries($id, $tenantId);
            }
            // Série criada antes de ter modelo próprio: a primeira ocorrência ainda é o modelo.
            $roots = Activity::admin()->where('tenantId', $tenantId)->whereNull('deletedAt')->whereNull('recurrenceParentId')->whereNull('seriesId')->whereNotNull('recurrenceRule')->where($open)->pluck('id');
            foreach ($roots as $id) {
                $created += $this->activities->materialize($id, $tenantId);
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
            $overdue = static fn () => Activity::admin()->where('tenantId', $tenantId)->whereNull('deletedAt')->where('status', 'OPEN')->where('dueDate', '<', $today);
            $groups = $overdue()->select('responsibleId', 'responsibleTeamId', Database::raw('count(*) as n'))->groupBy('responsibleId', 'responsibleTeamId')->toBase()->get();
            if ($groups->isEmpty()) {
                return;
            }
            // Atividades de equipe contam para cada membro.
            $teamIds = $groups->pluck('responsibleTeamId')->filter()->values()->all();
            $teamMembers = $teamIds ? TeamMember::admin()->where('tenantId', $tenantId)->whereIn('teamId', $teamIds)->get(['teamId', 'userId']) : collect();
            $active = MemberRemoval::activeMembers($tenantId)->pluck('userId')->flip();
            $byUser = [];
            $unattended = [];
            foreach ($groups as $g) {
                $users = $g->responsibleId ? [$g->responsibleId] : $teamMembers->where('teamId', $g->responsibleTeamId)->pluck('userId')->all();
                if (array_filter($users, static fn ($u) => isset($active[$u])) === []) {
                    array_push($unattended, ...$overdue()->where('responsibleId', $g->responsibleId)->where('responsibleTeamId', $g->responsibleTeamId)->pluck('id')->all());
                }
                foreach ($users as $u) {
                    $byUser[$u] = ($byUser[$u] ?? 0) + (int) $g->n;
                }
            }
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
            // Responsável que saiu ou foi desativado não recebe nada: um administrador fica sabendo.
            foreach (array_count_values(self::adminsFor($tenantId, $unattended)) as $admin => $n) {
                $this->alerts->notify((string) $admin, [
                    'tenantId' => $tenantId,
                    'category' => 'TASK',
                    'title' => 'Tarefas atrasadas',
                    'body' => ($n === 1 ? '1 atividade atrasada está' : "$n atividades atrasadas estão").' com quem não tem mais acesso ao escritório. Defina outro responsável.',
                    'link' => '/app/calendar?status=OVERDUE&view=list',
                    'prefKey' => 'overdueTasks',
                    'email' => true,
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
        $afterCommit = [];
        $claimed = Db::adminTx(function () use ($a, $now, &$afterCommit) {
            $claim = Activity::admin()->where('id', $a->id)->where('status', 'OPEN')->whereNull('deletedAt')->whereNull('alertSentAt')->where('alertAt', $a->alertAt)->update(['alertSentAt' => $now]);
            if (! $claim) {
                return false;
            }
            $recipients = self::reminderRecipients($a);
            // Ninguém da lista recebe (saiu, foi desativado ou não vê o processo): o lembrete vai a um administrador.
            $unattended = self::firstReachable($a, $recipients) === null;
            if ($unattended) {
                $admin = self::firstReachable($a, MemberRemoval::activeAdmins($a->tenantId));
                if ($admin === null) {
                    // Sem ninguém para avisar, o lembrete não se gasta: sai quando alguém assumir a atividade.
                    Activity::admin()->where('id', $a->id)->update(['alertSentAt' => null]);

                    return false;
                }
                $recipients = [$admin];
            }
            $note = $unattended ? ' Quem responde por esta atividade não recebe mais os avisos dela. Defina outro responsável.' : '';
            $this->alerts->notifyInTransaction($recipients, self::reminder($a, $note), 'admin', $afterCommit);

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
     * E-mail "Compromissos do dia" (7h) conforme notificationPrefs.dailyDigest (EVERY_DAY | BUSINESS_DAYS | NONE): os
     * compromissos em aberto do dia, cada um completo como na página da atividade (`AlertMail::dailyDigest`).
     * Compromisso que a pessoa não vê na Agenda (processo restrito) continua contado, sem os detalhes.
     */
    public function dailyDigest(Carbon $now, ?string $onlyTenant = null): array
    {
        return $this->dailyAgenda(false, $now, $onlyTenant);
    }

    /**
     * E-mail "Relatório do dia" (19h) conforme notificationPrefs.dailyReport (EVERY_DAY | BUSINESS_DAYS | NONE): as
     * atividades do dia em cumpridas, não cumpridas e pendentes (`AlertMail::dailyReport`). Entram as do dia em qualquer
     * situação e as de outros dias concluídas hoje.
     */
    public function dailyReport(Carbon $now, ?string $onlyTenant = null): array
    {
        return $this->dailyAgenda(true, $now, $onlyTenant);
    }

    /**
     * Os dois e-mails diários da agenda, para o responsável (ou os membros da equipe responsável) e os envolvidos. Um
     * e-mail por pessoa e escritório, com a frequência das preferências (dias úteis por padrão), os horários no fuso do
     * perfil e a conferência do vínculo no envio.
     */
    private function dailyAgenda(bool $report, Carbon $now, ?string $onlyTenant): array
    {
        $todayIso = ActivityUtils::spToday($now);
        $today = ActivityUtils::pureDate($todayIso);
        $holidays = array_fill_keys(array_column(Dates::nationalHolidays((int) $today->format('Y')), 'date'), true);
        $businessDay = Dates::isBusinessDay($today, $holidays);
        $kind = $report ? 'dailyReport' : 'dailyDigest';
        $sent = 0;
        $failed = $this->eachTenant("alerts.$kind", $onlyTenant, function (string $tenantId) use ($report, $kind, $todayIso, $businessDay, &$sent) {
            $acts = $this->dayActivities($tenantId, $todayIso, $report);
            if ($acts->isEmpty()) {
                return;
            }
            $tenantName = Tenant::admin()->where('id', $tenantId)->value('name');
            $byUser = [];
            $active = MemberRemoval::activeMembers($tenantId)->pluck('userId')->all();
            $recipientsOf = static fn (Activity $a) => array_unique([...self::responsibleOf($a), ...$a->participants->pluck('userId')->all()]);
            // Só gente que saiu ou foi desativada: a atividade entra no resumo de um administrador.
            $admins = self::adminsFor($tenantId, $acts->filter(static fn (Activity $a) => array_intersect($recipientsOf($a), $active) === [])->pluck('id')->values()->all());
            foreach ($acts as $a) {
                $a->setAttribute('participantIds', $a->participants->pluck('userId')->all());
                foreach (isset($admins[$a->id]) ? [$admins[$a->id]] : $recipientsOf($a) as $u) {
                    $byUser[$u][] = $a;
                }
            }
            $members = Membership::admin()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->whereIn('userId', array_keys($byUser))
                ->with(['user:id,email,name,isActive', 'user.preferences'])->get();
            $lookups = null;
            foreach ($members as $m) {
                $prefs = $m->user->preferences?->notificationPrefs;
                $pref = (is_array($prefs) ? ($prefs[$kind] ?? null) : null) ?? 'BUSINESS_DAYS';
                if ($pref === 'NEVER' || $pref === 'NONE' || ! $m->user->isActive) {
                    continue;
                }
                if ($pref === 'BUSINESS_DAYS' && ! $businessDay) {
                    continue;
                }
                $list = $byUser[$m->userId] ?? [];
                $lookups ??= $this->agendaLookups($tenantId, $acts);
                $teams = TeamMember::admin()->where('tenantId', $tenantId)->where('userId', $m->userId)->pluck('teamId')->all();
                $ids = array_map(static fn (Activity $a) => $a->id, $list);
                $visible = Activity::admin()->where('tenantId', $tenantId)->whereIn('id', array_values(array_unique($ids)))
                    ->where(ActivityUtils::visibleActivityWhere(MemberCtx::from($m, $teams)))->pluck('id')->all();
                $to = ['name' => (string) $m->user->name, 'tenantName' => $tenantName, 'day' => $todayIso, 'zone' => AlertMail::zone($m->user->preferences?->timezone)];
                $mail = $report ? AlertMail::dailyReport($list, $lookups, $visible, $to) : AlertMail::dailyDigest($list, $lookups, $visible, $to);
                // Reexecução do cron (job stalled, sobreposição) reencontra a mesma linha da outbox. No envio, o vínculo
                // ainda precisa estar ativo (`MailService::authorizedRecipient`).
                $out = $this->mail->persist($mail + [
                    'to' => $m->user->email,
                    'template' => "alerts.$kind",
                    'tenantId' => $tenantId,
                    'authorization' => ['userId' => $m->userId],
                ], 'admin', ($report ? 'report' : 'digest').":$todayIso:$tenantId:{$m->userId}");
                $this->mail->enqueuePersisted($out);
                $sent++;
            }
        });

        return ['sent' => $sent, 'failed' => $failed];
    }

    /**
     * Atividades do dia na ordem da Agenda (dia inteiro, sem horário e por horário). De manhã, só as em aberto; no
     * relatório, todas as do dia e, no fim, as de outros dias (ou sem data) concluídas hoje, pela hora da conclusão.
     * Registros não têm data na Agenda e ficam de fora.
     *
     * @return Collection<int, Activity>
     */
    private function dayActivities(string $tenantId, string $todayIso, bool $report): Collection
    {
        $today = ActivityUtils::pureDate($todayIso);
        $base = static fn () => Activity::admin()->where('tenantId', $tenantId)->whereNull('deletedAt')->where('type', '!=', 'RECORD')->with(self::RESPONSIBLE_TEAM);
        $day = $base()->where('dueDate', $today)->when(! $report, static fn ($q) => $q->where('status', 'OPEN'))
            ->orderBy('allDay', 'desc')->orderByRaw('"startAt" ASC NULLS FIRST')->orderBy('title')->orderBy('id')->get();
        if (! $report) {
            return $day;
        }
        $start = ActivityUtils::spDayStart($todayIso);
        $doneToday = $base()->where('status', 'DONE')->where('completedAt', '>=', $start)->where('completedAt', '<', $start->copy()->addDay())
            ->where(static fn ($w) => $w->whereNull('dueDate')->orWhere('dueDate', '!=', $today))->orderBy('completedAt')->orderBy('id')->get();

        return $day->concat($doneToday)->values();
    }

    /**
     * Nomes, equipes, processos e atendimentos das atividades do dia, lidos uma vez
     * por escritório.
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
            array_push($users, ...array_filter([$a->responsibleId, $a->createdById, $a->completedById, ...(array) $a->getAttribute('participantIds')]));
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

    /** Purga definitiva das atividades na lixeira há mais de 30 dias, e do modelo das séries que acabaram com elas. */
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
        // O modelo da série guarda título, observações e e-mails: encerrada e sem nenhuma ocorrência, vai embora com a última.
        ActivitySeries::admin()->when($onlyTenant, static fn ($q) => $q->where('tenantId', $onlyTenant))->where('recurrenceUntil', '<', ActivityUtils::pureDate(ActivityUtils::spToday($now)))
            ->whereNotExists(static fn ($q) => $q->from('Activity')->whereColumn('Activity.tenantId', 'ActivitySeries.tenantId')->whereColumn('Activity.seriesId', 'ActivitySeries.id'))->delete();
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
