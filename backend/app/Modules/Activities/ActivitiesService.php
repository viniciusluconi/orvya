<?php

namespace App\Modules\Activities;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\CourtHearings;
use App\Core\Shared\Enums;
use App\Core\Shared\Permissions;
use App\Core\Shared\Schemas\Activities;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Core\Support\Reports;
use App\Core\Support\Sanitize;
use App\Models\Activity;
use App\Models\ActivityAttachment;
use App\Models\ActivityParticipant;
use App\Models\ActivityTitleItem;
use App\Models\Checklist;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\KanbanColumn;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\StakeholderRole;
use App\Models\TaskList;
use App\Models\Team;
use App\Models\User;
use App\Models\Workflow;
use App\Modules\Alerts\AlertsService;
use App\Modules\Alerts\HearingFeedback;
use App\Modules\Matters\MattersUtil;
use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

/** Regras de domínio das atividades (activities.service.ts). */
class ActivitiesService
{
    private const ARTICLE = ['TASK' => 'a tarefa', 'EVENT' => 'o evento', 'DEADLINE' => 'o prazo', 'HEARING' => 'a audiência'];

    private const ASSIGNED_TITLE = [
        'TASK' => 'Tarefa atribuída a você', 'EVENT' => 'Evento atribuído a você', 'DEADLINE' => 'Prazo atribuído a você',
        'HEARING' => 'Audiência atribuída a você', 'RECORD' => 'Registro atribuído a você',
    ];

    private const TEAM_ASSIGNED_TITLE = [
        'TASK' => 'Tarefa atribuída à sua equipe', 'EVENT' => 'Evento atribuído à sua equipe', 'DEADLINE' => 'Prazo atribuído à sua equipe',
        'HEARING' => 'Audiência atribuída à sua equipe', 'RECORD' => 'Registro atribuído à sua equipe',
    ];

    private const COPY_FIELDS = [
        'type', 'title', 'titleItemId', 'description', 'priority', 'allDay', 'location', 'modality', 'courthouse', 'courtRoom', 'meetingUrl', 'alertAmount', 'alertUnit',
        'externalEmails', 'responsibleId', 'responsibleTeamId', 'createdById', 'taskListId', 'matterId', 'restrictedMatterId', 'consultationId', 'kanbanBoardId', 'kanbanColumnId',
        'recurrenceRule', 'recurrenceUntil',
    ];

    /** Campos acompanhados no Histórico de alterações, na ordem do texto. */
    private const TRACKED = [
        ['key' => 'title', 'label' => 'o título', 'kind' => null],
        ['key' => 'description', 'label' => 'as observações', 'kind' => 'skip'],
        ['key' => 'dueDate', 'label' => 'a data', 'kind' => 'date'],
        ['key' => 'startAt', 'label' => 'o início', 'kind' => 'instant'],
        ['key' => 'endAt', 'label' => 'o término', 'kind' => 'instant'],
        ['key' => 'responsibleId', 'label' => 'o responsável', 'kind' => 'responsible'],
        ['key' => 'priority', 'label' => 'a prioridade', 'kind' => 'priority'],
        ['key' => 'location', 'label' => 'o local', 'kind' => null],
        ['key' => 'modality', 'label' => 'a modalidade', 'kind' => 'modality'],
        ['key' => 'courthouse', 'label' => 'o fórum', 'kind' => null],
        ['key' => 'courtRoom', 'label' => 'a sala do fórum', 'kind' => null],
        ['key' => 'meetingUrl', 'label' => 'o link da sala virtual', 'kind' => null],
        ['key' => 'matterId', 'label' => 'o processo/caso', 'kind' => 'skip'],
        ['key' => 'consultationId', 'label' => 'o atendimento', 'kind' => 'skip'],
        ['key' => 'taskListId', 'label' => 'a lista de tarefas', 'kind' => 'skip'],
        ['key' => 'kanbanColumnId', 'label' => 'a coluna do kanban', 'kind' => 'skip'],
        ['key' => 'participantIds', 'label' => 'os envolvidos', 'kind' => 'list'],
        ['key' => 'alertAmount', 'label' => 'o alerta', 'kind' => null],
        ['key' => 'recurrenceRule', 'label' => 'a recorrência', 'kind' => 'skip'],
    ];

    public function __construct(
        private AuditService $audit,
        private AlertsService $alerts,
        private HolidaysService $holidays,
    ) {}

    // ---------------------------------------------------------------- helpers

    /** Relações da listagem (LIST_INCLUDE do original). @return list<string> */
    public static function listWith(): array
    {
        return [
            'participants:activityId,userId',
            'responsibleTeam:id,name',
            'matter:id,title,type,cnjNumber',
            'consultation:id,subject',
            'kanbanColumn:id,name,mapsToStatus,boardId',
            'kanbanColumn.board:id,name',
        ];
    }

    /** Contagens da listagem: comentários manuais e checklists. @return array<int|string, mixed> */
    public static function listCounts(): array
    {
        return ['comments as commentCount' => static fn ($q) => $q->where('kind', 'MANUAL'), 'checklists as checklistCount'];
    }

    private static function listQuery(): Builder
    {
        return Activity::query()->with(self::listWith())->withCount(self::listCounts());
    }

    private static function versionConflict(int $version): AppError
    {
        return Errors::conflict('VERSION_CONFLICT', 'Esta atividade foi alterada por outra pessoa. Recarregue para ver a versão mais recente.', ['version' => $version]);
    }

    /** Registro só muda pelo próprio formulário: não tem conclusão, data de vencimento, kanban, checklists nem workflows. */
    private static function assertNotRecord(Activity $a): void
    {
        if ($a->type === 'RECORD') {
            throw Errors::rule('RECORD_READONLY', 'Registros não têm conclusão, prazo nem kanban. Use “Editar” para alterar o registro.');
        }
    }

    /** Título do registro: o começo do texto, sem marcação. */
    private static function recordTitle(string $html): string
    {
        $text = Sanitize::plainText((string) preg_replace('~</(p|div|li|h[1-4]|blockquote|tr)>|<br\s*/?>~iu', ' ', $html));
        $text = str_replace(['&nbsp;', '&lt;', '&gt;', '&quot;', '&#39;', '&amp;'], [' ', '<', '>', '"', "'", '&'], $text);
        $text = Js::trim((string) preg_replace('/\s+/u', ' ', $text));

        return mb_strlen($text) > 200 ? Js::trim(mb_substr($text, 0, 199)).'…' : $text;
    }

    /**
     * Campos usados pelas regras de permissão.
     *
     * @param  Activity|array<string, mixed>  $a
     * @return array{type: string, createdById: string, responsibleId: ?string, responsibleTeamId: ?string, participantIds: list<string>}
     */
    public function ref(Activity|array $a): array
    {
        if ($a instanceof Activity) {
            $participantIds = $a->relationLoaded('participants') ? $a->participants->pluck('userId')->all() : [];

            return ['type' => $a->type, 'createdById' => $a->createdById, 'responsibleId' => $a->responsibleId, 'responsibleTeamId' => $a->responsibleTeamId, 'participantIds' => $participantIds];
        }
        $participants = $a['participantIds'] ?? array_column($a['participants'] ?? [], 'userId');

        return ['type' => $a['type'], 'createdById' => $a['createdById'], 'responsibleId' => $a['responsibleId'], 'responsibleTeamId' => $a['responsibleTeamId'] ?? null, 'participantIds' => $participants];
    }

    /** @return array{canEdit: bool, canDelete: bool, canComplete: bool} */
    public function perms(MemberCtx $m, Activity|array $a): array
    {
        $r = $this->ref($a);

        return ['canEdit' => Permissions::canEditActivity($m, $r), 'canDelete' => Permissions::canDeleteActivity($m, $r), 'canComplete' => Permissions::canCompleteActivity($m, $r)];
    }

    /** Formato de saída da atividade, igual ao JSON do original. @return array<string, mixed> */
    public function out(Activity $a, ?string $today = null): array
    {
        $today ??= ActivityUtils::spToday();
        $row = $a->toArray();
        $due = ActivityUtils::isoOf($a->dueDate);
        unset($row['participants'], $row['restrictedMatterId']);
        if (isset($row['kanbanColumn'])) {
            unset($row['kanbanColumn']['boardId']);
        }
        $row['dueDate'] = $due;
        $row['recurrenceUntil'] = ActivityUtils::isoOf($a->recurrenceUntil);
        $row['participantIds'] = $a->relationLoaded('participants') ? $a->participants->pluck('userId')->all() : [];
        $row['commentCount'] = (int) ($row['commentCount'] ?? 0);
        $row['checklistCount'] = (int) ($row['checklistCount'] ?? 0);
        $row['overdue'] = $a->status === 'OPEN' && $due !== null && $due < $today;

        return $row;
    }

    public function findVisible(string $id, array $opts = []): Activity
    {
        $m = Ctx::member();
        $query = Activity::query()->where('id', $id)->with('participants')->where(ActivityUtils::visibleActivityWhere($m));
        ! empty($opts['deleted']) ? $query->whereNotNull('deletedAt') : $query->whereNull('deletedAt');
        $a = $query->first();
        if (! $a) {
            throw Errors::notFound('Atividade não encontrada.');
        }

        return $a;
    }

    /** @param iterable<string|null> $ids @return array<string, string> */
    private function userNames(iterable $ids): array
    {
        $list = array_values(array_unique(array_filter([...$ids], Js::truthy(...))));
        if ($list === []) {
            return [];
        }

        return User::admin()->whereIn('id', $list)->pluck('name', 'id')->all();
    }

    private function actorName(): string
    {
        return Ctx::get()->userName ?? 'Sistema';
    }

    /** Comentário automático (Histórico de alterações). */
    public function history(string $activityId, string $text, ?string $tenantId = null): void
    {
        $tenantId ??= Ctx::tenantId();
        Ctx::runAsTenant($tenantId, static fn () => Comment::query()->create([
            'tenantId' => $tenantId, 'activityId' => $activityId, 'authorId' => Ctx::get()->userId, 'kind' => 'AUTOMATIC', 'text' => mb_substr($text, 0, 5000), 'mentions' => [],
        ]));
    }

    /** @param list<string|null> $userIds */
    private function notifyInvolved(Activity $a, array $userIds, string $title, ?string $body = null): void
    {
        $me = Ctx::get()->userId;
        $ids = array_values(array_filter($userIds, static fn ($u) => Js::truthy($u) && $u !== $me));
        if ($ids === []) {
            return;
        }
        $this->alerts->notify($ids, [
            'category' => ActivityUtils::ALERT_CATEGORY_OF[$a->type] ?? null,
            'title' => $title,
            'body' => $body ?? Enums::ACTIVITY_TYPE_LABEL[$a->type].': '.$a->title,
            'link' => ActivityUtils::activityLink($a->id, $a->type),
            'prefKey' => ActivityUtils::PREF_KEY_OF[$a->type] ?? null,
            'email' => true,
            'activityId' => $a->id,
        ]);
    }

    /** Avisa quem passou a responder pela atividade (o usuário ou os membros da equipe), exceto quem já respondia. @param list<string> $before */
    private function notifyResponsible(Activity $a, string $title, array $before = []): void
    {
        $ids = array_values(array_filter(ActivityUtils::responsibleUserIds($a->responsibleId, $a->responsibleTeamId), static fn ($u) => ! in_array($u, $before, true)));
        $this->notifyInvolved($a, $ids, $a->responsibleTeamId ? self::TEAM_ASSIGNED_TITLE[$a->type] : $title);
    }

    private function assertMember(string $userId, string $path): void
    {
        $ok = Membership::admin()->where('tenantId', Ctx::tenantId())->where('userId', $userId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->exists();
        if (! $ok) {
            throw Errors::field($path, 'Usuário não encontrado no escritório.');
        }
    }

    /**
     * Valida referências (responsável, envolvidos, lista, processo, atendimento, kanban, pai) e completa o quadro pela coluna.
     *
     * @param  array<string, mixed>  $a
     */
    private function assertRefs(MemberCtx $m, array &$a, ?Closure $changed = null): ?KanbanColumn
    {
        $changed ??= static fn (string $key) => true;
        $has = static fn (string $key) => Js::truthy($a[$key] ?? null);

        if ($has('responsibleId') && $changed('responsibleId')) {
            $this->assertMember($a['responsibleId'], 'responsibleId');
        }
        if ($has('responsibleTeamId') && $changed('responsibleTeamId')) {
            $team = Team::query()->where('id', $a['responsibleTeamId'])->withCount('members')->first();
            if (! $team) {
                throw Errors::field('responsibleId', 'Equipe não encontrada.');
            }
            if (! $team->members_count) {
                throw Errors::field('responsibleId', 'A equipe não tem membros.');
            }
        }
        if (! empty($a['participantIds']) && $changed('participantIds')) {
            foreach ($a['participantIds'] as $participant) {
                $this->assertMember($participant, 'participantIds');
            }
        }
        if ($has('taskListId') && $changed('taskListId') && ! TaskList::query()->where('id', $a['taskListId'])->exists()) {
            throw Errors::field('taskListId', 'Lista de tarefas não encontrada.');
        }
        if ($has('matterId') && $changed('matterId') && ! Matter::query()->where('id', $a['matterId'])->where(ActivityUtils::visibleMatterWhere($m))->exists()) {
            throw Errors::field('matterId', 'Processo ou caso não encontrado.');
        }
        // REV-017 (defeito herdado): fora de audiência o andamento não era conferido e a FK composta respondia 409 IN_USE.
        if ($has('sourceMovementId') && $changed('sourceMovementId') && ! Movement::query()->where('id', $a['sourceMovementId'])->exists()) {
            throw Errors::field('sourceMovementId', 'Andamento não encontrado.');
        }
        if ($has('consultationId') && $changed('consultationId') && ! Consultation::query()->where('id', $a['consultationId'])->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere($m))->exists()) {
            throw Errors::field('consultationId', 'Atendimento não encontrado.');
        }
        if ($has('parentActivityId') && $changed('parentActivityId') && ! Activity::query()->where('id', $a['parentActivityId'])->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere($m))->exists()) {
            throw Errors::field('parentActivityId', 'Atividade não encontrada.');
        }
        // Vincular à publicação expõe que ela existe e conta no painel de publicações: exige o mesmo acesso.
        if ($has('sourcePublicationId') && $changed('sourcePublicationId')) {
            if (! Permissions::can($m, 'publications.access')) {
                throw Errors::forbidden('Seu perfil não permite vincular publicações.');
            }
            if (! Publication::query()->where('id', $a['sourcePublicationId'])->exists()) {
                throw Errors::field('sourcePublicationId', 'Publicação não encontrada.');
            }
        }
        if ($has('kanbanColumnId') && ($changed('kanbanColumnId') || $changed('kanbanBoardId'))) {
            $col = KanbanColumn::query()->where('id', $a['kanbanColumnId'])->first();
            if (! $col || ($has('kanbanBoardId') && $col->boardId !== $a['kanbanBoardId'])) {
                throw Errors::field('kanbanColumnId', 'Coluna do kanban não encontrada.');
            }
            $a['kanbanBoardId'] = $col->boardId;

            return $col;
        }
        if (! $has('kanbanColumnId')) {
            $a['kanbanBoardId'] = null;
        }

        return null;
    }

    /**
     * Normaliza datas por tipo: data pura para Tarefa/Prazo; Evento/Audiência derivam `dueDate` do início (SP).
     *
     * @param  array<string, mixed>  $a
     * @return array<string, mixed>
     */
    private function dataOf(string $type, array $a): array
    {
        $has = static fn (string $key) => Js::truthy($a[$key] ?? null);
        $startAt = $has('startAt') ? Carbon::parse($a['startAt'])->utc() : null;
        $endAt = $has('endAt') ? Carbon::parse($a['endAt'])->utc() : null;
        $dueDate = $has('dueDate') ? ActivityUtils::pureDate($a['dueDate']) : null;
        if ($type === 'TASK' || $type === 'DEADLINE') {
            $startAt = null;
            $endAt = null;
        } elseif ($startAt) {
            if ($has('allDay')) {
                $startAt = ActivityUtils::spDayStart(ActivityUtils::spDateOf($startAt));
                $endAt = $endAt ? ActivityUtils::spDayStart(ActivityUtils::spDateOf($endAt)) : $startAt;
            }
            $dueDate = ActivityUtils::pureDate(ActivityUtils::spDateOf($startAt));
        }
        $modality = $a['modality'] ?? null;
        $online = ($type === 'EVENT' || $type === 'HEARING') && ($modality === 'VIRTUAL' || $modality === 'HIBRIDO');

        return [
            'title' => $a['title'] ?? null,
            'titleItemId' => $a['titleItemId'] ?? null,
            'description' => $a['description'] ?? null,
            'priority' => $a['priority'] ?? 0,
            'startAt' => $startAt,
            'endAt' => $endAt,
            'allDay' => ($type === 'EVENT' || $type === 'HEARING') && $has('allDay'),
            'dueDate' => $dueDate,
            // Virtual ou Híbrida: só o link da sala virtual; local, fórum e sala ficam vazios (e vice-versa).
            'location' => $online ? null : ($a['location'] ?? null),
            'modality' => $modality,
            'courthouse' => $type === 'HEARING' && ! $online ? ($a['courthouse'] ?? null) : null,
            'courtRoom' => $type === 'HEARING' && ! $online ? ($a['courtRoom'] ?? null) : null,
            'meetingUrl' => $online ? ($a['meetingUrl'] ?? null) : null,
            'alertAmount' => $a['alertAmount'] ?? null,
            'alertUnit' => $has('alertAmount') ? ($a['alertUnit'] ?? null) : null,
            'alertAt' => ActivityUtils::computeAlertAt(['startAt' => $startAt, 'dueDate' => $dueDate, 'alertAmount' => $a['alertAmount'] ?? null, 'alertUnit' => $a['alertUnit'] ?? null]),
            'externalEmails' => $a['externalEmails'] ?? [],
            'responsibleId' => $a['responsibleId'] ?? null,
            'responsibleTeamId' => $has('responsibleId') ? null : ($a['responsibleTeamId'] ?? null),
            'taskListId' => $a['taskListId'] ?? null,
            'matterId' => $a['matterId'] ?? null,
            'consultationId' => $a['consultationId'] ?? null,
            'parentActivityId' => $a['parentActivityId'] ?? null,
            'kanbanBoardId' => $has('kanbanColumnId') ? ($a['kanbanBoardId'] ?? null) : null,
            'kanbanColumnId' => $a['kanbanColumnId'] ?? null,
            'recurrenceRule' => $a['recurrenceRule'] ?? null,
            'recurrenceUntil' => $has('recurrenceUntil') ? ActivityUtils::pureDate($a['recurrenceUntil']) : null,
            'sourcePublicationId' => $a['sourcePublicationId'] ?? null,
            'sourceMovementId' => $a['sourceMovementId'] ?? null,
        ];
    }

    /**
     * Valores prontos para `Builder::update`, que não aplica os casts dos models.
     *
     * @param  array<string, mixed>  $values
     * @return array<string, mixed>
     */
    private static function forUpdate(array $values): array
    {
        if (array_key_exists('externalEmails', $values)) {
            $values['externalEmails'] = Db::arrayParam($values['externalEmails'] ?? []);
        }

        return $values;
    }

    /**
     * O aviso pode estar aberto em outra aba enquanto alguém agenda ou altera a audiência.
     *
     * @param  array<string, mixed>  $fields
     */
    private function saveHearingSuggestion(string $type, array $fields, ?Activity $before, callable $save): mixed
    {
        if ($type !== 'HEARING' || ! Js::truthy($fields['sourceMovementId'] ?? null)) {
            return $save();
        }

        return Db::tx(function () use ($fields, $before, $save) {
            $tenantId = Ctx::tenantId();
            $matterId = $fields['matterId'] ?? null;
            Db::app()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$tenantId:hearing-suggestion:".($matterId ?? 'null')]);
            $movement = Js::truthy($matterId)
                ? Movement::query()->where('tenantId', $tenantId)->where('id', $fields['sourceMovementId'])->where('matterId', $matterId)->where('source', 'AUTOMATIC')->first()
                : null;
            $detection = $movement ? CourtHearings::detectCourtHearing($movement->contentHtml) : null;
            if (! $detection || $detection['event'] === 'CANCELED') {
                throw Errors::rule('INVALID_HEARING_MOVEMENT', 'O andamento não informa um agendamento ou redesignação de audiência deste processo.');
            }
            $hearings = Activity::query()->where('tenantId', $tenantId)->where('matterId', $matterId)->where('type', 'HEARING')->whereNull('deletedAt')->get();
            if ($hearings->contains(static fn ($hearing) => $hearing->id !== $before?->id && $hearing->sourceMovementId === $movement->id)) {
                throw Errors::conflict('HEARING_ALREADY_SCHEDULED', 'Este andamento já foi utilizado em uma audiência. Atualize as notificações.');
            }
            $active = $hearings->filter(static fn ($hearing) => $hearing->status === 'OPEN')->values()->all();
            $target = CourtHearingMatch::hearingSlotOf([
                'title' => $fields['title'] ?? $detection['title'],
                'startAt' => Js::truthy($fields['startAt'] ?? null) ? Carbon::parse($fields['startAt'])->utc() : null,
                'allDay' => $fields['allDay'] ?? null,
            ]);
            // O usuário completa o que não veio no andamento; a verificação usa também esses dados confirmados.
            $plan = CourtHearingMatch::planCourtHearing(['date' => $detection['date'] ?? $target['date'], 'time' => $detection['time'] ?? $target['time']] + $detection, $active);
            if (! $plan) {
                throw Errors::conflict('HEARING_ALREADY_SCHEDULED', 'Esta audiência já está agendada no aplicativo. Atualize as notificações.');
            }
            $isCandidate = $before && array_filter($plan['candidates'], static fn ($hearing) => $hearing->id === $before->id) !== [];
            if ($before && ($before->status !== 'OPEN' || $plan['action'] !== 'RESCHEDULE' || ! $isCandidate)) {
                throw Errors::conflict('HEARING_NOT_MATCHED', 'A audiência escolhida não corresponde à audiência ativa informada no andamento. Atualize as notificações.');
            }
            if (! $before && $plan['action'] === 'RESCHEDULE') {
                throw Errors::conflict('HEARING_ALREADY_SCHEDULED', 'A audiência já está agendada. Redesignar a audiência existente evita um cadastro duplicado.');
            }
            foreach ($active as $hearing) {
                if ($hearing->id !== $before?->id && CourtHearingMatch::matchesCourtHearing($hearing, $target)) {
                    throw Errors::conflict('HEARING_ALREADY_SCHEDULED', 'Já existe uma audiência agendada para os dados informados.');
                }
            }
            $saved = $save();
            // Aplicar pela badge confirma a sugestão; trocar a data ou o horário extraídos indica erro da extração.
            $corrected = ($detection['date'] !== null && $detection['date'] !== $target['date']) || ($detection['time'] !== null && $target['time'] !== null && $detection['time'] !== $target['time']);
            HearingFeedback::recordHearingFeedback([
                'tenantId' => $tenantId, 'userId' => Ctx::userId(), 'movement' => $movement, 'detection' => $detection, 'action' => $plan['action'],
                'vote' => $corrected ? 'DOWN' : 'UP', 'source' => $corrected ? 'APPLIED_CORRECTED' : 'APPLIED',
                'activityId' => $saved?->id ?? $before?->id, 'appliedDate' => $target['date'], 'appliedTime' => $target['time'],
            ]);

            return $saved;
        });
    }

    /** @param array<string, mixed> $fields */
    private function resolveTitle(string $type, array &$fields): ActivityTitleItem
    {
        if (! Js::truthy($fields['titleItemId'] ?? null)) {
            throw Errors::field('titleItemId', 'Selecione um título cadastrado.');
        }
        $item = ActivityTitleItem::query()->where('id', $fields['titleItemId'])->where('type', $type)->first();
        if (! $item) {
            throw Errors::field('titleItemId', 'Título não encontrado na tabela deste tipo de atividade.');
        }
        $fields['title'] = $item->name;

        return $item;
    }

    private function nextKanbanPosition(string $columnId): int
    {
        $max = Activity::query()->where('kanbanColumnId', $columnId)->whereNull('deletedAt')->max('kanbanPosition');

        return ($max ?? -1) + 1;
    }

    // ---------------------------------------------------------------- listagem

    /**
     * Filtro da listagem de atividades.
     *
     * @param  array<string, mixed>  $q
     */
    public function buildWhere(array $q, MemberCtx $m): Closure
    {
        return static function ($w) use ($q, $m) {
            $today = ActivityUtils::spToday();
            $types = $q['types'] ?? null;
            $matterId = $q['matterId'] ?? null;
            $has = static fn (string $key) => Js::truthy($q[$key] ?? null);
            $list = static fn (string $key) => ! empty($q[$key]);

            $w->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere($m));
            if (array_key_exists('priority', $q)) {
                $w->where('priority', $q['priority']);
            }
            if ($list('types')) {
                $w->whereIn('type', $types);
            }
            // Registros só aparecem na aba Atividades do processo (fora da agenda, kanban e área de trabalho).
            if (! $has('matterId') && ! in_array('RECORD', $types ?? [], true)) {
                $w->where('type', '!=', 'RECORD');
            }
            $status = $q['status'] ?? null;
            if ($status === 'OVERDUE') {
                $w->where('status', 'OPEN')->where('dueDate', '<', ActivityUtils::pureDate($today));
            } elseif (Js::truthy($status) && $status !== 'ALL') {
                $w->where('status', $status);
            }
            if ($list('responsibleIds') || $list('responsibleTeamIds')) {
                $w->where(static function ($or) use ($q, $list) {
                    if ($list('responsibleIds')) {
                        $or->orWhere(ActivityUtils::responsibleWhere($q['responsibleIds']));
                    }
                    if ($list('responsibleTeamIds')) {
                        $or->orWhereIn('responsibleTeamId', $q['responsibleTeamIds']);
                    }
                });
            }
            if ($list('participantIds')) {
                $w->whereHas('participants', static fn ($p) => $p->whereIn('userId', $q['participantIds']));
            }
            if ($list('createdByIds')) {
                $w->whereIn('createdById', $q['createdByIds']);
            }
            if ($list('people')) {
                $roles = $list('roles') ? $q['roles'] : ['RESPONSIBLE', 'PARTICIPANT', 'CREATOR'];
                $people = $q['people'];
                $w->where(static function ($or) use ($roles, $people) {
                    $hasRole = false;
                    if (in_array('RESPONSIBLE', $roles, true)) {
                        $hasRole = true;
                        $or->orWhere(ActivityUtils::responsibleWhere($people));
                    }
                    if (in_array('PARTICIPANT', $roles, true)) {
                        $hasRole = true;
                        $or->orWhereHas('participants', static fn ($p) => $p->whereIn('userId', $people));
                    }
                    if (in_array('CREATOR', $roles, true)) {
                        $hasRole = true;
                        $or->orWhereIn('createdById', $people);
                    }
                    if (! $hasRole) {
                        // `OR: []` no Prisma não casa nenhuma linha.
                        $or->whereRaw('FALSE');
                    }
                });
            }
            if ($has('matterId')) {
                $w->where('matterId', $matterId);
            }
            if ($has('consultationId')) {
                $w->where('consultationId', $q['consultationId']);
            }
            if ($has('taskListId')) {
                $w->where('taskListId', $q['taskListId']);
            }
            if ($has('parentActivityId')) {
                $w->where('parentActivityId', $q['parentActivityId']);
            }
            if ($has('mine')) {
                $w->where(static fn ($or) => $or->where(ActivityUtils::myResponsibleWhere($m))->orWhereHas('taskList', static fn ($t) => $t->where('ownerId', $m->userId)));
            }
            $term = isset($q['q']) ? Js::trim((string) $q['q']) : '';
            if ($term !== '') {
                // Prisma envia o termo sem escapar: `%` e `_` continuam sendo curingas, como no original.
                $like = "%$term%";
                $w->where(static fn ($or) => $or->where('title', 'ilike', $like)->orWhere('description', 'ilike', $like)->orWhere('location', 'ilike', $like)
                    ->orWhereHas('matter', static fn ($r) => $r->where('title', 'ilike', $like))
                    ->orWhereHas('consultation', static fn ($r) => $r->where('subject', 'ilike', $like)));
            }
            $from = isset($q['from']) && $q['from'] !== '' ? substr($q['from'], 0, 10) : null;
            $to = isset($q['to']) && $q['to'] !== '' ? substr($q['to'], 0, 10) : null;
            if ($from !== null || $to !== null) {
                $range = static function ($r) use ($from, $to) {
                    if ($from !== null) {
                        $r->where('dueDate', '>=', ActivityUtils::pureDate($from));
                    }
                    if ($to !== null) {
                        $r->where('dueDate', '<=', ActivityUtils::pureDate($to));
                    }
                };
                if ($has('includeOverdue') && $from !== null) {
                    $w->where(static fn ($or) => $or->where($range)->orWhere(static fn ($o) => $o->where('status', 'OPEN')->where('dueDate', '<', ActivityUtils::pureDate($from))));
                } else {
                    $w->where($range);
                }
            }
        };
    }

    private function applyOrder(Builder $query, ?string $sort, string $view): Builder
    {
        if ($view === 'calendar') {
            return $query->orderByRaw('"dueDate" ASC NULLS LAST')->orderBy('allDay', 'desc')->orderByRaw('"startAt" ASC NULLS FIRST')->orderBy('title')->orderBy('id');
        }
        [$field, $dir] = array_pad(explode(':', $sort ?? ''), 2, null);
        $d = $dir === 'desc' ? 'desc' : 'asc';
        $query->orderBy('status');
        switch ($field) {
            case 'priority':
                return $query->orderBy('priority', $d)->orderByRaw('"dueDate" ASC NULLS LAST')->orderBy('createdAt', 'desc')->orderBy('id');
            case 'title':
                return $query->orderBy('title', $d)->orderBy('id');
            case 'createdAt':
                return $query->orderBy('createdAt', $d)->orderBy('id');
            case 'dueDate':
                return $query->orderByRaw('"dueDate" '.strtoupper($d).' NULLS LAST')->orderByRaw('"startAt" '.strtoupper($d).' NULLS LAST')->orderBy('createdAt', 'desc')->orderBy('id');
            default:
                return $query->orderByRaw('"dueDate" ASC NULLS LAST')->orderByRaw('"startAt" ASC NULLS LAST')->orderBy('createdAt', 'desc')->orderBy('id');
        }
    }

    /** @param array<string, mixed> $q */
    public function list(array $q): array
    {
        $m = Ctx::member();
        $where = $this->buildWhere($q, $m);
        $sort = $q['sort'] ?? null;
        $view = Js::truthy($sort) && $q['view'] === 'calendar' ? 'list' : $q['view'];
        $today = ActivityUtils::spToday();
        if ($q['view'] === 'calendar') {
            $rows = $this->applyOrder(self::listQuery()->where($where), $sort, $view)->limit(3000)->get();
            $total = Activity::query()->where($where)->count();

            return ['items' => $rows->map(fn (Activity $r) => $this->out($r, $today))->all(), 'nextCursor' => null, 'total' => $total, 'truncated' => $total > $rows->count()];
        }
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $rows = $this->applyOrder(self::listQuery()->where($where), $sort, $view)->offset($offset)->limit($q['limit'] + 1)->get()->all();
        $total = Activity::query()->where($where)->count();
        $page = Pagination::toPage($rows, $offset, $q['limit'], $total);
        $page['items'] = array_map(fn (Activity $r) => $this->out($r, $today), $page['items']);

        return $page;
    }

    public function detail(string $id): array
    {
        $m = Ctx::member();
        $a = $this->findVisible($id);
        /** @var Activity $full */
        $full = Activity::query()->where('id', $a->id)
            ->with(self::listWith())
            ->with(['matter.parties' => static fn ($q) => $q->orderBy('id')->select(['id', 'matterId', 'roleId', 'contactId']), 'matter.parties.contact:id,name'])
            ->withCount(self::listCounts())
            ->first();
        $parties = $full?->matter?->parties;
        $roleIds = $parties ? $parties->pluck('roleId')->filter()->unique()->values()->all() : [];
        $roleNames = $roleIds ? StakeholderRole::query()->whereIn('id', $roleIds)->pluck('name', 'id')->all() : [];
        $checklists = Checklist::query()->where('activityId', $id)->orderBy('createdAt')->get();
        $children = self::listQuery()->where('parentActivityId', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere($m))
            ->orderBy('status')->orderByRaw('"dueDate" ASC NULLS LAST')->orderBy('createdAt')->get();
        $parent = Js::truthy($a->parentActivityId)
            ? Activity::query()->where('id', $a->parentActivityId)->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere($m))->first(['id', 'title', 'type'])
            : null;
        $attachments = ActivityAttachment::query()->where('activityId', $id)->orderBy('createdAt')->orderBy('id')->get(ActivityAttachmentsService::ATTACHMENT_SELECT);
        $breadcrumbs = [];
        if ($full?->matter) {
            $breadcrumbs[] = ['id' => $full->matter->id, 'title' => $full->matter->title, 'type' => $full->matter->type];
        }
        if ($full?->consultation) {
            $breadcrumbs[] = ['id' => $full->consultation->id, 'title' => $full->consultation->subject, 'type' => 'CONSULTATION'];
        }
        if ($parent) {
            $breadcrumbs[] = ['id' => $parent->id, 'title' => $parent->title, 'type' => $parent->type];
        }
        $today = ActivityUtils::spToday();
        $out = $this->out($full, $today);
        if ($full?->matter) {
            $matter = $full->matter->toArray();
            $matter['parties'] = $full->matter->parties->map(static fn ($party) => [
                'contactName' => $party->contact->name,
                'roleName' => $party->roleId ? ($roleNames[$party->roleId] ?? null) : null,
            ])->all();
            $out['matter'] = $matter;
        } else {
            $out['matter'] = null;
        }

        return $out + [
            'breadcrumbs' => $breadcrumbs,
            'attachments' => $attachments,
            'permissions' => $this->perms($m, $a),
            'checklists' => $checklists,
            'children' => $children->map(fn (Activity $c) => $this->out($c, $today) + ['permissions' => $this->perms($m, $c)])->all(),
            'seriesId' => $a->recurrenceParentId ?? ($a->recurrenceRule ? $a->id : null),
        ];
    }

    // ---------------------------------------------------------------- criação

    /** @param array<string, mixed> $input @param array{skipAlerts?: bool} $opts */
    public function create(array $input, array $opts = []): array
    {
        $m = Ctx::member();
        if (! Permissions::canCreateActivity($m, $input['type'])) {
            throw Errors::forbidden('Seu perfil não permite criar prazos e audiências.');
        }
        $titleItem = $this->resolveTitle($input['type'], $input);
        if (! array_key_exists('description', $input) && Js::truthy($titleItem->defaultDescription)) {
            $input['description'] = $titleItem->defaultDescription;
        }
        // Sem coluna informada (nem "nenhuma" explícita), a atividade entra no CRM em "A Fazer" do quadro padrão.
        if (! array_key_exists('kanbanColumnId', $input) && ! array_key_exists('kanbanBoardId', $input)) {
            $placement = ActivityUtils::defaultKanbanPlacement();
            if (! empty($placement['kanbanColumnId'])) {
                $input['kanbanBoardId'] = $placement['kanbanBoardId'];
                $input['kanbanColumnId'] = $placement['kanbanColumnId'];
            }
        }
        $col = $this->assertRefs($m, $input);
        $data = $this->dataOf($input['type'], $input);
        $status = $col?->mapsToStatus === 'DONE' ? 'DONE' : 'OPEN';
        /** @var Activity $created */
        $created = $this->saveHearingSuggestion($input['type'], $input, null, function () use ($data, $input, $status, $m) {
            return Db::tx(function () use ($data, $input, $status, $m) {
                $row = Activity::query()->create(array_merge($data, [
                    'tenantId' => Ctx::tenantId(),
                    'title' => $input['title'],
                    'type' => $input['type'],
                    'status' => $status,
                    'completedAt' => $status === 'DONE' ? Carbon::now() : null,
                    'completedById' => $status === 'DONE' ? $m->userId : null,
                    'createdById' => $m->userId,
                    'kanbanPosition' => Js::truthy($data['kanbanColumnId']) ? $this->nextKanbanPosition($data['kanbanColumnId']) : 0,
                ]));
                $this->syncParticipants($row->id, $input['participantIds'] ?? []);

                return $row->load('participants');
            });
        });
        $this->history($created->id, $this->actorName().' criou '.self::ARTICLE[$input['type']].'.');
        if (empty($opts['skipAlerts'])) {
            $this->notifyResponsible($created, self::ASSIGNED_TITLE[$created->type]);
            $responsible = ActivityUtils::responsibleUserIds($created->responsibleId, $created->responsibleTeamId);
            $this->notifyInvolved($created, array_values(array_filter($input['participantIds'] ?? [], static fn ($p) => ! in_array($p, $responsible, true))), 'Você foi envolvido em uma atividade');
        }
        if ($created->recurrenceRule) {
            $this->materialize($created->id);
        }

        return $this->detail($created->id);
    }

    /** Substitui os envolvidos da atividade. @param list<string> $userIds */
    private function syncParticipants(string $activityId, array $userIds, bool $replace = false): void
    {
        if ($replace) {
            ActivityParticipant::query()->where('activityId', $activityId)->delete();
        }
        $unique = array_values(array_unique($userIds));
        if ($unique !== []) {
            ActivityParticipant::insertRows(array_map(static fn (string $userId) => ['activityId' => $activityId, 'userId' => $userId], $unique));
        }
    }

    // ---------------------------------------------------------------- registros

    /**
     * Campos do registro: texto (HTML saneado), processo, responsável e data/hora informadas.
     *
     * @param  array<string, mixed>  $b
     * @return array<string, mixed>
     */
    private function recordData(MemberCtx $m, array $b, ?Activity $before = null): array
    {
        $description = Sanitize::cleanHtml($b['contentHtml']);
        $title = self::recordTitle($description);
        if ($title === '') {
            throw Errors::field('contentHtml', 'Obrigatório');
        }
        $responsibleId = $b['responsibleId'] ?? $before?->responsibleId ?? $m->userId;
        $next = ['responsibleId' => $responsibleId, 'matterId' => $b['matterId']];
        // Na edição, só revalida o que mudou (um responsável que saiu do escritório não impede corrigir o texto).
        $this->assertRefs($m, $next, static function (string $key) use ($before, &$next) {
            return ! $before || json_encode($before->getAttribute($key)) !== json_encode($next[$key] ?? null);
        });

        return ['title' => $title, 'description' => $description, 'matterId' => $b['matterId'], 'responsibleId' => $responsibleId, 'startAt' => MattersUtil::localDateTime($b['date'], $b['time'] ?? null), 'allDay' => ! Js::truthy($b['time'] ?? null)];
    }

    /** Registro (igual ao andamento manual): sem conclusão, prazo, alertas, kanban nem notificações. @param array<string, mixed> $b */
    public function createRecord(array $b): array
    {
        $m = Ctx::member();
        $data = $this->recordData($m, $b);
        $created = Activity::query()->create($data + ['tenantId' => Ctx::tenantId(), 'type' => 'RECORD', 'status' => 'OPEN', 'createdById' => $m->userId]);
        $this->history($created->id, $this->actorName().' criou o registro.');

        return $this->detail($created->id);
    }

    /** @param array<string, mixed> $b */
    public function updateRecord(string $id, array $b): array
    {
        $m = Ctx::member();
        $a = $this->findVisible($id);
        if ($a->type !== 'RECORD') {
            throw Errors::notFound('Registro não encontrado.');
        }
        if (! Permissions::canEditActivity($m, $this->ref($a))) {
            throw Errors::forbidden();
        }
        $data = $this->recordData($m, $b, $a);
        Activity::query()->where('id', $a->id)->update($data + ['version' => Database::raw('"version" + 1')]);
        $this->history($a->id, $this->actorName().' editou o registro.');

        return $this->detail($a->id);
    }

    /** Materializa ocorrências futuras de uma série (janela de 90 dias). Retorna quantas foram criadas. */
    public function materialize(string $rootId, ?string $tenantId = null, int $windowDays = 90): int
    {
        $tenantId ??= Ctx::tenantId();

        return Ctx::runAsTenant($tenantId, function () use ($rootId, $tenantId, $windowDays) {
            /** @var Activity|null $root */
            $root = Activity::query()->where('id', $rootId)->whereNull('deletedAt')->with('participants')->first();
            if (! $root?->recurrenceRule) {
                return 0;
            }
            $base = $root->startAt ?? $root->dueDate;
            if (! $base) {
                return 0;
            }
            $isInstant = (bool) $root->startAt;
            $limitIso = ActivityUtils::addDaysIso(ActivityUtils::spToday(), $windowDays);
            $endOfDay = static fn (string $iso) => ActivityUtils::spDayStart($iso)->addMilliseconds(86400000 - 1);
            $limit = $isInstant ? $endOfDay($limitIso) : ActivityUtils::pureDate($limitIso);
            if ($root->recurrenceUntil) {
                $until = $isInstant ? $endOfDay(ActivityUtils::isoOf($root->recurrenceUntil)) : $root->recurrenceUntil;
                if ($until->lt($limit)) {
                    $limit = $until;
                }
            }
            $duration = $root->startAt && $root->endAt ? $root->endAt->getTimestampMs() - $root->startAt->getTimestampMs() : null;

            // Criação, edição e o cron podem materializar a mesma série ao mesmo tempo: a leitura das ocorrências
            // existentes e a inserção ficam sob um bloqueio da série, para que a segunda execução veja a primeira.
            return Db::tx(function () use ($root, $base, $isInstant, $limit, $duration, $tenantId) {
                Db::app()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$tenantId:recurrence:{$root->id}"]);
                $existing = Activity::query()->where('tenantId', $tenantId)->where('recurrenceParentId', $root->id)->get(['startAt', 'dueDate']);
                $key = static fn (?Carbon $date) => $date ? ($isInstant ? $date->copy()->utc()->format('Y-m-d\TH:i:s.v\Z') : ActivityUtils::isoOf($date)) : '';
                $have = [];
                $lastExisting = 0;
                foreach ($existing as $e) {
                    $point = $isInstant ? $e->startAt : $e->dueDate;
                    $have[$key($point)] = true;
                    $lastExisting = max($lastExisting, $point?->getTimestampMs() ?? 0);
                }
                $dates = array_values(array_filter(
                    ActivityUtils::occurrencesAfter($base, $root->recurrenceRule, $limit),
                    static fn (Carbon $d) => $d->getTimestampMs() > $lastExisting && ! isset($have[$key($d)]),
                ));
                if ($dates === []) {
                    return 0;
                }
                $rows = [];
                $parts = [];
                foreach ($dates as $d) {
                    $id = (string) Str::uuid();
                    $copy = [];
                    foreach (self::COPY_FIELDS as $field) {
                        $copy[$field] = $root->{$field};
                    }
                    $dueDate = $isInstant ? ActivityUtils::pureDate(ActivityUtils::spDateOf($d)) : $d;
                    $rows[] = $copy + [
                        'id' => $id,
                        'tenantId' => $tenantId,
                        'status' => 'OPEN',
                        'startAt' => $isInstant ? $d : null,
                        'endAt' => $isInstant && $duration !== null ? $d->copy()->addMilliseconds($duration) : null,
                        'dueDate' => $dueDate,
                        'alertAt' => ActivityUtils::computeAlertAt(['startAt' => $isInstant ? $d : null, 'dueDate' => $dueDate, 'alertAmount' => $root->alertAmount, 'alertUnit' => $root->alertUnit]),
                        'recurrenceParentId' => $root->id,
                    ];
                    foreach ($root->participants as $participant) {
                        $parts[] = ['activityId' => $id, 'userId' => $participant->userId, 'tenantId' => $tenantId];
                    }
                }
                Activity::insertRows($rows);
                if ($parts !== []) {
                    ActivityParticipant::insertRows($parts);
                }

                return count($rows);
            });
        });
    }

    // ---------------------------------------------------------------- edição

    /** @param array<string, mixed> $body */
    public function update(string $id, array $body, string $scope, ?string $ifMatch = null): array
    {
        $m = Ctx::member();
        $a = $this->findVisible($id);
        self::assertNotRecord($a);
        if (! Permissions::canEditActivity($m, $this->ref($a))) {
            throw Errors::forbidden();
        }
        $expected = Js::truthy($ifMatch) ? Js::number(str_replace('"', '', (string) preg_replace('~^W/~', '', (string) $ifMatch))) : ($body['version'] ?? null);
        if ($expected !== null && is_finite($expected) && $expected != $a->version) {
            throw self::versionConflict($a->version);
        }
        $current = $this->toFields($a);
        $patch = array_filter($body, static fn ($v, $k) => $k !== 'version' && $k !== 'status', ARRAY_FILTER_USE_BOTH);
        // Responsável é usuário OU equipe: escolher um limpa o outro.
        if (Js::truthy($patch['responsibleId'] ?? null)) {
            $patch['responsibleTeamId'] = null;
        } elseif (Js::truthy($patch['responsibleTeamId'] ?? null)) {
            $patch['responsibleId'] = null;
        }
        $merged = array_merge($current, $patch);
        if (array_key_exists('kanbanColumnId', $patch) && $patch['kanbanColumnId'] === null) {
            $merged['kanbanBoardId'] = null;
        }
        $issues = Activities::validateActivityByType($a->type, $merged);
        if ($issues !== []) {
            throw Errors::validation($issues);
        }
        $changed = static function (string $k) use (&$patch, $current) {
            return array_key_exists($k, $patch) && json_encode($patch[$k]) !== json_encode($current[$k] ?? null);
        };
        // Registros antigos podem manter seu título; alterações exigem um item do catálogo.
        if (Js::truthy($patch['titleItemId'] ?? null) || $changed('titleItemId') || $changed('title')) {
            $this->resolveTitle($a->type, $merged);
            $patch['title'] = $merged['title'];
            $patch['titleItemId'] = $merged['titleItemId'];
        }
        $col = $this->assertRefs($m, $merged, $changed);
        $data = $this->dataOf($a->type, $merged);
        $columnChanged = $data['kanbanColumnId'] !== $a->kanbanColumnId;
        $extra = [];
        foreach (['startAt', 'dueDate', 'alertAmount', 'alertUnit'] as $k) {
            if ($changed($k)) {
                $extra['alertSentAt'] = null;
                break;
            }
        }
        if ($columnChanged && Js::truthy($data['kanbanColumnId'])) {
            $extra['kanbanPosition'] = $this->nextKanbanPosition($data['kanbanColumnId']);
            if ($col?->mapsToStatus === 'DONE' && $a->status === 'OPEN') {
                $extra += ['status' => 'DONE', 'completedAt' => Carbon::now(), 'completedById' => $m->userId];
            }
        }
        $participantsChanged = array_key_exists('participantIds', $patch) && $changed('participantIds');
        // A gravação reescreve a linha a partir da leitura acima: só vale se ninguém a alterou no intervalo
        // (edição, conclusão ou movimento no kanban incrementam a versão).
        try {
            /** @var Activity $updated */
            $updated = $this->saveHearingSuggestion($a->type, array_merge($merged, ['sourceMovementId' => $body['sourceMovementId'] ?? null]), $a, function () use ($a, $data, $extra, $participantsChanged, $patch) {
                return Db::tx(function () use ($a, $data, $extra, $participantsChanged, $patch) {
                    $affected = Activity::query()->where('id', $a->id)->where('version', $a->version)->update(self::forUpdate(array_merge($data, $extra, [
                        'title' => $data['title'],
                        'version' => Database::raw('"version" + 1'),
                    ])));
                    if ($affected === 0) {
                        throw (new ModelNotFoundException)->setModel(Activity::class, [$a->id]);
                    }
                    if ($participantsChanged) {
                        $this->syncParticipants($a->id, $patch['participantIds'] ?? [], true);
                    }

                    return Activity::query()->where('id', $a->id)->with('participants')->firstOrFail();
                });
            });
        } catch (ModelNotFoundException $error) {
            $latest = Activity::query()->where('id', $a->id)->first(['version']);
            throw $latest ? self::versionConflict($latest->version) : $error;
        }
        $this->recordDiff($a, $updated, $current);
        if ($updated->responsibleId !== $a->responsibleId || $updated->responsibleTeamId !== $a->responsibleTeamId) {
            $this->notifyResponsible($updated, 'Uma atividade foi delegada a você', ActivityUtils::responsibleUserIds($a->responsibleId, $a->responsibleTeamId));
        }
        if ($participantsChanged) {
            $before = $a->participants->pluck('userId')->all();
            $responsible = ActivityUtils::responsibleUserIds($updated->responsibleId, $updated->responsibleTeamId);
            $this->notifyInvolved($updated, array_values(array_filter($patch['participantIds'] ?? [], static fn ($p) => ! in_array($p, $before, true) && ! in_array($p, $responsible, true))), 'Você foi envolvido em uma atividade');
        }
        if ($scope === 'following' && ($a->recurrenceParentId || $a->recurrenceRule)) {
            $this->applyToFollowing($a, $updated, $patch);
        } elseif (! $a->recurrenceRule && ! $a->recurrenceParentId && $updated->recurrenceRule) {
            $this->materialize($updated->id);
        }

        return $this->detail($updated->id);
    }

    /** @return array<string, mixed> */
    private function toFields(Activity $a): array
    {
        return [
            'title' => $a->title,
            'titleItemId' => $a->titleItemId,
            'description' => $a->description,
            'priority' => $a->priority,
            'startAt' => $a->startAt?->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'),
            'endAt' => $a->endAt?->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'),
            'allDay' => $a->allDay,
            'dueDate' => ActivityUtils::isoOf($a->dueDate),
            'location' => $a->location,
            'modality' => $a->modality,
            'courthouse' => $a->courthouse,
            'courtRoom' => $a->courtRoom,
            'meetingUrl' => $a->meetingUrl,
            'alertAmount' => $a->alertAmount,
            'alertUnit' => $a->alertUnit,
            'externalEmails' => $a->externalEmails,
            'responsibleId' => $a->responsibleId,
            'responsibleTeamId' => $a->responsibleTeamId,
            'participantIds' => $a->participants->pluck('userId')->all(),
            'taskListId' => $a->taskListId,
            'matterId' => $a->matterId,
            'consultationId' => $a->consultationId,
            'parentActivityId' => $a->parentActivityId,
            'kanbanBoardId' => $a->kanbanBoardId,
            'kanbanColumnId' => $a->kanbanColumnId,
            'recurrenceRule' => $a->recurrenceRule,
            'recurrenceUntil' => ActivityUtils::isoOf($a->recurrenceUntil),
            'sourcePublicationId' => $a->sourcePublicationId,
            'sourceMovementId' => $a->sourceMovementId,
        ];
    }

    /** @param array<string, mixed> $current */
    private function recordDiff(Activity $before, Activity $after, array $current): void
    {
        $afterFields = $this->toFields($after);
        $lines = [];
        $names = $this->userNames([$before->responsibleId, $after->responsibleId]);
        $teamIds = array_values(array_filter([$before->responsibleTeamId, $after->responsibleTeamId]));
        $teams = $teamIds ? Team::query()->whereIn('id', $teamIds)->pluck('name', 'id')->all() : [];
        $responsibleOf = static function (array $f) use ($teams, $names) {
            if (! empty($f['responsibleTeamId'])) {
                return 'equipe '.($teams[$f['responsibleTeamId']] ?? '—');
            }

            return ! empty($f['responsibleId']) ? ($names[$f['responsibleId']] ?? '—') : null;
        };
        $fmt = static function (?string $kind, mixed $v) {
            if ($v === null || $v === '' || (is_array($v) && $v === [])) {
                return '—';
            }

            return match ($kind) {
                'date' => Reports::fmtDate($v),
                'instant' => Reports::fmtDateTime($v),
                'responsible' => $v,
                'priority' => Enums::PRIORITY_LABEL[(int) $v] ?? (string) $v,
                'modality' => Enums::MODALITY_LABEL[$v] ?? $v,
                default => is_bool($v) ? ($v ? 'true' : 'false') : (string) $v,
            };
        };
        foreach (self::TRACKED as $t) {
            $o = $t['kind'] === 'responsible' ? $responsibleOf($current) : ($current[$t['key']] ?? null);
            $n = $t['kind'] === 'responsible' ? $responsibleOf($afterFields) : ($afterFields[$t['key']] ?? null);
            if (json_encode($o) === json_encode($n)) {
                continue;
            }
            if ($t['key'] === 'dueDate' && ($before->type === 'EVENT' || $before->type === 'HEARING')) {
                continue;
            }
            $lines[] = $t['kind'] === 'skip' || $t['kind'] === 'list'
                ? "alterou {$t['label']}"
                : "alterou {$t['label']} de \"{$fmt($t['kind'], $o)}\" para \"{$fmt($t['kind'], $n)}\"";
        }
        if ($lines !== []) {
            $this->history($after->id, $this->actorName().' '.implode('; ', $lines).'.');
        }
    }

    /** @param array<string, mixed> $patch */
    private function applyToFollowing(Activity $a, Activity $updated, array $patch): void
    {
        $rootId = $a->recurrenceParentId ?? $a->id;
        $pivot = $a->startAt ?? $a->dueDate;
        if (! $pivot) {
            return;
        }
        $query = Activity::query()->whereNull('deletedAt')->where('id', '!=', $a->id)
            ->where(static fn ($w) => $w->where('id', $rootId)->orWhere('recurrenceParentId', $rootId))
            ->with('participants');
        $a->startAt ? $query->where('startAt', '>', $a->startAt) : $query->where('dueDate', '>', $a->dueDate);
        $following = $query->get();
        $shiftMs = $a->startAt && $updated->startAt ? $updated->startAt->getTimestampMs() - $a->startAt->getTimestampMs() : 0;
        $dueShiftDays = ! $a->startAt && $a->dueDate && $updated->dueDate ? (int) round(($updated->dueDate->getTimestampMs() - $a->dueDate->getTimestampMs()) / 86400000) : 0;
        $durationMs = $updated->startAt && $updated->endAt ? $updated->endAt->getTimestampMs() - $updated->startAt->getTimestampMs() : null;
        $plain = [];
        foreach (['title', 'titleItemId', 'description', 'priority', 'allDay', 'location', 'modality', 'courthouse', 'courtRoom', 'meetingUrl', 'alertAmount', 'alertUnit', 'externalEmails', 'responsibleId', 'responsibleTeamId', 'matterId', 'consultationId', 'taskListId'] as $k) {
            if (array_key_exists($k, $patch)) {
                $plain[$k] = $updated->{$k};
            }
        }
        foreach ($following as $f) {
            $data = $plain + ['version' => Database::raw('"version" + 1')];
            if ($f->startAt && $shiftMs) {
                $ns = $f->startAt->copy()->addMilliseconds($shiftMs);
                $data['startAt'] = $ns;
                $data['dueDate'] = ActivityUtils::pureDate(ActivityUtils::spDateOf($ns));
                if ($durationMs !== null) {
                    $data['endAt'] = $ns->copy()->addMilliseconds($durationMs);
                }
            } elseif ($f->startAt && $durationMs !== null && array_key_exists('endAt', $patch)) {
                $data['endAt'] = $f->startAt->copy()->addMilliseconds($durationMs);
            } elseif (! $f->startAt && $f->dueDate && $dueShiftDays) {
                $data['dueDate'] = $f->dueDate->copy()->addDays($dueShiftDays);
            }
            // Mesma regra da edição individual: alerta recalculado volta a poder ser enviado.
            $alertInput = static fn (array $over = []) => array_merge(['startAt' => $f->startAt, 'dueDate' => $f->dueDate, 'alertAmount' => $f->alertAmount, 'alertUnit' => $f->alertUnit], $over);
            $next = ActivityUtils::computeAlertAt($alertInput(array_intersect_key($data, array_flip(['startAt', 'dueDate', 'alertAmount', 'alertUnit']))));
            $previous = ActivityUtils::computeAlertAt($alertInput());
            $data['alertAt'] = $next;
            if ($next?->getTimestampMs() !== $previous?->getTimestampMs()) {
                $data['alertSentAt'] = null;
            }
            Db::tx(function () use ($f, $data, $patch) {
                Activity::query()->where('id', $f->id)->update(self::forUpdate($data));
                if (array_key_exists('participantIds', $patch)) {
                    $this->syncParticipants($f->id, $patch['participantIds'] ?? [], true);
                }
            });
        }
        if ($following->isNotEmpty()) {
            $this->history($a->id, $this->actorName()." aplicou as alterações também às {$following->count()} próximas ocorrências.");
        }
    }

    // ---------------------------------------------------------------- exclusão / lixeira

    public function remove(string $id, string $scope): array
    {
        $m = Ctx::member();
        $a = $this->findVisible($id);
        if (! Permissions::canDeleteActivity($m, $this->ref($a))) {
            throw Errors::forbidden();
        }
        $now = Carbon::now();
        Activity::query()->where('id', $a->id)->update(['deletedAt' => $now]);
        $extra = 0;
        if ($scope === 'following' && ($a->recurrenceParentId || $a->recurrenceRule)) {
            $rootId = $a->recurrenceParentId ?? $a->id;
            $query = Activity::query()->whereNull('deletedAt')->where(static fn ($w) => $w->where('id', $rootId)->orWhere('recurrenceParentId', $rootId));
            if ($a->startAt) {
                $query->where('startAt', '>', $a->startAt);
            } elseif ($a->dueDate) {
                $query->where('dueDate', '>', $a->dueDate);
            } else {
                $query->where('id', '__none__');
            }
            $extra = $query->update(['deletedAt' => $now]);
            // Encerra a série para que o cron não gere novas ocorrências.
            if ($a->dueDate) {
                Activity::query()->where('id', $rootId)->update(['recurrenceUntil' => $a->dueDate->copy()->subMilliseconds(86400000)]);
            }
        }
        $this->history($a->id, $this->actorName().' excluiu a atividade'.($extra ? " e $extra ocorrência(s) seguinte(s)" : '').'.');
        $this->audit->log(['action' => 'activity.delete', 'entity' => 'Activity', 'entityId' => $a->id, 'before' => ['title' => $a->title, 'type' => $a->type, 'scope' => $scope, 'following' => $extra]]);

        return ['deleted' => 1 + $extra];
    }

    public function trash(): array
    {
        $m = Ctx::member();
        $since = Carbon::now()->subMilliseconds(30 * 86400000);
        $query = self::listQuery()->whereNotNull('deletedAt')->where('deletedAt', '>=', $since)->where(ActivityUtils::visibleActivityWhere($m));
        if ($m->profile !== 'COORDINATOR') {
            $query->where('createdById', $m->userId);
        }
        $rows = $query->orderBy('deletedAt', 'desc')->limit(200)->get();

        return ['items' => $rows->map(fn (Activity $r) => $this->out($r) + ['purgeAt' => $r->deletedAt->copy()->addMilliseconds(30 * 86400000)->utc()->format('Y-m-d\TH:i:s.v\Z')])->all(), 'nextCursor' => null];
    }

    public function restore(string $id): array
    {
        $m = Ctx::member();
        $a = $this->findVisible($id, ['deleted' => true]);
        if (! Permissions::canDeleteActivity($m, $this->ref($a))) {
            throw Errors::forbidden();
        }
        Activity::query()->where('id', $a->id)->update(['deletedAt' => null, 'version' => Database::raw('"version" + 1')]);
        $this->history($a->id, $this->actorName().' restaurou a atividade da lixeira.');
        $this->audit->log(['action' => 'activity.restore', 'entity' => 'Activity', 'entityId' => $a->id]);

        return $this->detail($a->id);
    }

    // ---------------------------------------------------------------- status

    /** @param array{columnId?: ?string, result?: ?string, sourceMovementId?: ?string} $opts */
    public function setStatus(string $id, string $status, array $opts = []): array
    {
        $m = Ctx::member();
        $a = $this->findVisible($id);
        if (! Permissions::canCompleteActivity($m, $this->ref($a))) {
            throw Errors::forbidden();
        }
        $cancellation = null;
        $sourceMovementId = $opts['sourceMovementId'] ?? null;
        if (Js::truthy($sourceMovementId)) {
            $movement = $a->matterId ? Movement::query()->where('id', $sourceMovementId)->where('matterId', $a->matterId)->where('source', 'AUTOMATIC')->first() : null;
            $detection = $movement ? CourtHearings::detectCourtHearing($movement->contentHtml) : null;
            if ($status !== 'CANCELED' || $a->type !== 'HEARING' || ! $detection || $detection['event'] !== 'CANCELED') {
                throw Errors::rule('INVALID_HEARING_MOVEMENT', 'O andamento não informa o cancelamento de audiência deste processo.');
            }
            if ($a->status !== 'OPEN' && $a->sourceMovementId !== $sourceMovementId) {
                throw Errors::conflict('HEARING_NOT_ACTIVE', 'Esta audiência não está mais ativa. Atualize os avisos.');
            }
            if ($a->status === 'OPEN' && ! CourtHearingMatch::matchesCourtHearing($a, $detection)) {
                throw Errors::conflict('HEARING_NOT_MATCHED', 'A data, o horário ou o tipo desta audiência não correspondem ao cancelamento informado no andamento.');
            }
            if (Activity::query()->where('matterId', $a->matterId)->where('sourceMovementId', $sourceMovementId)->where('id', '!=', $a->id)->where('type', 'HEARING')->exists()) {
                throw Errors::conflict('HEARING_MOVEMENT_HANDLED', 'O cancelamento deste andamento já foi aplicado a outra audiência. Atualize as notificações.');
            }
            $cancellation = ['movement' => $movement, 'detection' => $detection];
        }
        $hasColumn = array_key_exists('columnId', $opts);
        if ($a->status === $status && ! $hasColumn) {
            return $this->detail($a->id);
        }
        $data = ['status' => $status, 'version' => Database::raw('"version" + 1')];
        if (Js::truthy($sourceMovementId)) {
            $data['sourceMovementId'] = $sourceMovementId;
        }
        $result = $opts['result'] ?? null;
        if ($status === 'DONE') {
            $data += ['completedAt' => Carbon::now(), 'completedById' => $m->userId, 'completionResult' => $result];
        } else {
            $data += ['completedAt' => null, 'completedById' => null, 'completionResult' => $status === 'CANCELED' ? $result : null];
        }
        // Sincroniza com o kanban: concluída → coluna mapeada como concluída; reaberta saindo dela → primeira coluna.
        if (! $hasColumn && $a->kanbanBoardId) {
            $cols = KanbanColumn::query()->where('boardId', $a->kanbanBoardId)->orderBy('position')->get();
            $current = $cols->firstWhere('id', $a->kanbanColumnId);
            if ($status === 'DONE') {
                $done = $cols->firstWhere('mapsToStatus', 'DONE');
                if ($done && $done->id !== $a->kanbanColumnId) {
                    $data += ['kanbanColumnId' => $done->id, 'kanbanPosition' => $this->nextKanbanPosition($done->id)];
                }
            } elseif ($current?->mapsToStatus === 'DONE') {
                $first = $cols->first(static fn ($c) => $c->mapsToStatus !== 'DONE');
                if ($first) {
                    $data += ['kanbanColumnId' => $first->id, 'kanbanPosition' => $this->nextKanbanPosition($first->id)];
                }
            }
        }
        if ($a->status !== $status) {
            // Conclusões simultâneas: só a que muda o estado registra histórico e notifica.
            $count = Activity::query()->where('id', $a->id)->where('version', $a->version)->where('status', $a->status)->update($data);
            if (! $count) {
                $latest = $this->findVisible($id);
                if ($latest->status === $status) {
                    return $this->detail($a->id);
                }
                throw self::versionConflict($latest->version);
            }
            // Cancelar pela badge confirma a sugestão de cancelamento do andamento.
            if ($cancellation) {
                HearingFeedback::recordHearingFeedback(['tenantId' => Ctx::tenantId(), 'userId' => $m->userId, 'action' => 'CANCEL', 'vote' => 'UP', 'source' => 'APPLIED', 'activityId' => $a->id] + $cancellation);
            }
            $verb = $status === 'DONE' ? 'concluiu' : ($status === 'CANCELED' ? 'cancelou' : 'reabriu');
            $note = Js::truthy($result) && $status !== 'OPEN' ? ' '.($status === 'DONE' ? 'Resultado' : 'Motivo').": $result" : '';
            $this->history($a->id, $this->actorName()." $verb a atividade.$note");
            if ($status === 'DONE' && $a->createdById !== $m->userId) {
                $this->notifyInvolved($a, [$a->createdById], 'Uma atividade foi concluída', Enums::ACTIVITY_TYPE_LABEL[$a->type].": {$a->title} — ".Enums::ACTIVITY_STATUS_LABEL['DONE']);
            }
        }

        return $this->detail($a->id);
    }

    /** Move o cartão no kanban: coluna mapeada como concluída conclui; sair dela reabre. */
    public function moveCard(string $id, string $columnId, int $position): array
    {
        $m = Ctx::member();
        $a = $this->findVisible($id);
        self::assertNotRecord($a);
        $col = KanbanColumn::query()->where('id', $columnId)->with('board')->first();
        if (! $col) {
            throw Errors::field('columnId', 'Coluna do kanban não encontrada.');
        }
        $r = $this->ref($a);
        $fromCol = $a->kanbanColumnId ? KanbanColumn::query()->where('id', $a->kanbanColumnId)->first() : null;
        $status = null;
        if ($col->mapsToStatus === 'DONE' && $a->status !== 'DONE') {
            $status = 'DONE';
        } elseif ($col->mapsToStatus !== 'DONE' && $a->status === 'DONE' && ($fromCol?->mapsToStatus === 'DONE' || ! $fromCol)) {
            $status = 'OPEN';
        }
        $allowed = $status ? Permissions::canCompleteActivity($m, $r) : Permissions::canEditActivity($m, $r) || Permissions::canCompleteActivity($m, $r);
        if (! $allowed) {
            throw Errors::forbidden();
        }
        $siblings = Activity::query()->where('kanbanColumnId', $col->id)->whereNull('deletedAt')->where('id', '!=', $a->id)
            ->orderBy('kanbanPosition')->orderBy('createdAt')->get(['id', 'kanbanPosition']);
        $pos = max(0, min($position, $siblings->count()));
        $ids = $siblings->pluck('id')->all();
        $order = [...array_slice($ids, 0, $pos), $a->id, ...array_slice($ids, $pos)];
        $data = ['kanbanBoardId' => $col->boardId, 'kanbanColumnId' => $col->id, 'kanbanPosition' => $pos, 'version' => Database::raw('"version" + 1')];
        // Uma cancelada solta na coluna de concluídas não leva o motivo do cancelamento como resultado.
        if ($status === 'DONE') {
            $data += ['status' => $status, 'completedAt' => Carbon::now(), 'completedById' => $m->userId, 'completionResult' => null];
        }
        if ($status === 'OPEN') {
            $data += ['status' => $status, 'completedAt' => null, 'completedById' => null, 'completionResult' => null];
        }
        Activity::query()->where('id', $a->id)->update($data);
        $byId = $siblings->keyBy('id');
        foreach ($order as $i => $itemId) {
            $sib = $byId[$itemId] ?? null;
            if ($sib && $sib->kanbanPosition !== $i) {
                Activity::query()->where('id', $sib->id)->update(['kanbanPosition' => $i]);
            }
        }
        if ($a->kanbanColumnId !== $col->id) {
            $suffix = $status === 'DONE' ? ' e concluiu a atividade' : ($status === 'OPEN' ? ' e reabriu a atividade' : '');
            $this->history($a->id, $this->actorName()." moveu o cartão para a coluna \"{$col->name}\" do quadro \"{$col->board->name}\"$suffix.");
        }

        return $this->detail($a->id);
    }

    // ---------------------------------------------------------------- ações rápidas

    /** @param array<string, mixed> $b */
    public function quick(string $id, array $b): array
    {
        $patch = [];
        if (array_key_exists('responsibleId', $b)) {
            $patch['responsibleId'] = $b['responsibleId'];
        } elseif (array_key_exists('responsibleTeamId', $b)) {
            $patch['responsibleTeamId'] = $b['responsibleTeamId'];
        }
        if (array_key_exists('priority', $b)) {
            $patch['priority'] = $b['priority'];
        }
        $a = $this->findVisible($id);
        if (array_key_exists('dueDate', $b) || array_key_exists('startAt', $b)) {
            if ($a->type === 'EVENT' || $a->type === 'HEARING') {
                $target = $b['startAt'] ?? (Js::truthy($b['dueDate'] ?? null) ? $this->shiftToDate($a, $b['dueDate']) : null);
                if (! Js::truthy($target)) {
                    throw Errors::field('dueDate', 'Obrigatório');
                }
                $dur = $a->startAt && $a->endAt ? $a->endAt->getTimestampMs() - $a->startAt->getTimestampMs() : null;
                $patch['startAt'] = $target;
                $patch['endAt'] = $dur !== null ? Js::isoFromMs(Carbon::parse($target)->getTimestampMs() + $dur) : null;
            } else {
                $patch['dueDate'] = $b['dueDate'] ?? null;
            }
        }

        return $this->update($id, $patch, 'this');
    }

    private function shiftToDate(Activity $a, string $iso): string
    {
        if (! $a->startAt) {
            return Js::isoFromMs(ActivityUtils::spDayStart($iso)->getTimestampMs());
        }
        $timeOfDay = $a->startAt->getTimestampMs() - ActivityUtils::spDayStart(ActivityUtils::spDateOf($a->startAt))->getTimestampMs();

        return Js::isoFromMs(ActivityUtils::spDayStart($iso)->getTimestampMs() + $timeOfDay);
    }

    /** @param array{preset: string, date?: string} $b */
    public function reschedule(string $id, array $b): array
    {
        $a = $this->findVisible($id);
        self::assertNotRecord($a);
        $today = ActivityUtils::spToday();
        $iso = match ($b['preset']) {
            'TOMORROW' => ActivityUtils::addDaysIso($today, 1),
            'NEXT_MONDAY' => ActivityUtils::nextMondayIso($today),
            'DATE' => $b['date'],
            default => null,
        };
        if (! $iso && $a->type !== 'TASK') {
            throw Errors::rule('DATE_REQUIRED', 'Esta atividade precisa de uma data.');
        }

        return $this->quick($id, ['dueDate' => $iso]);
    }

    // ---------------------------------------------------------------- checklists

    private function assertInvolvedOrEditor(Activity $a): void
    {
        self::assertNotRecord($a);
        $m = Ctx::member();
        $r = $this->ref($a);
        if (! Permissions::canEditActivity($m, $r) && ! Permissions::canCompleteActivity($m, $r)) {
            throw Errors::forbidden();
        }
    }

    /** @param list<array<string, mixed>> $items @return list<array{id: string, text: string, done: bool}> */
    private static function normItems(array $items): array
    {
        return array_map(static fn (array $i) => ['id' => Js::truthy($i['id'] ?? null) ? $i['id'] : (string) Str::uuid(), 'text' => $i['text'], 'done' => (bool) ($i['done'] ?? false)], $items);
    }

    public function checklists(string $id): mixed
    {
        $this->findVisible($id);

        return Checklist::query()->where('activityId', $id)->orderBy('createdAt')->get();
    }

    /** @param array{title: string, items: list<array<string, mixed>>} $b */
    public function addChecklist(string $id, array $b): Checklist
    {
        $a = $this->findVisible($id);
        $this->assertInvolvedOrEditor($a);
        $c = Checklist::query()->create(['activityId' => $a->id, 'title' => $b['title'], 'items' => self::normItems($b['items'])]);
        $this->history($a->id, $this->actorName()." adicionou o checklist \"{$b['title']}\".");

        return $c;
    }

    private function checklistOf(Activity $a, string $cid): Checklist
    {
        $c = Checklist::query()->where('id', $cid)->where('activityId', $a->id)->first();
        if (! $c) {
            throw Errors::notFound();
        }

        return $c;
    }

    /** @param array{title: string, items: list<array<string, mixed>>} $b */
    public function updateChecklist(string $id, string $cid, array $b): Checklist
    {
        $a = $this->findVisible($id);
        $this->assertInvolvedOrEditor($a);
        $c = $this->checklistOf($a, $cid);
        $c->update(['title' => $b['title'], 'items' => self::normItems($b['items'])]);

        return $c;
    }

    public function toggleChecklistItem(string $id, string $cid, string $itemId, ?bool $done = null): Checklist
    {
        $a = $this->findVisible($id);
        $this->assertInvolvedOrEditor($a);
        $c = $this->checklistOf($a, $cid);
        $items = $c->items ?? [];
        $index = null;
        foreach ($items as $i => $item) {
            if (($item['id'] ?? null) === $itemId) {
                $index = $i;
                break;
            }
        }
        if ($index === null) {
            throw Errors::notFound();
        }
        $items[$index]['done'] = $done ?? ! $items[$index]['done'];
        $c->update(['items' => $items]);

        return $c;
    }

    public function removeChecklist(string $id, string $cid): void
    {
        $a = $this->findVisible($id);
        $this->assertInvolvedOrEditor($a);
        $c = $this->checklistOf($a, $cid);
        $title = $c->title;
        $c->delete();
        $this->history($a->id, $this->actorName()." removeu o checklist \"$title\".");
    }

    // ---------------------------------------------------------------- comentários e histórico

    /** @param iterable<Comment> $rows @return list<array<string, mixed>> */
    private function withAuthors(iterable $rows): array
    {
        $rows = [...$rows];
        $names = $this->userNames(array_map(static fn (Comment $r) => $r->authorId, $rows));

        return array_map(static fn (Comment $r) => $r->toArray() + ['authorName' => $r->authorId ? ($names[$r->authorId] ?? null) : 'Sistema'], $rows);
    }

    public function comments(string $id): array
    {
        $this->findVisible($id);

        return $this->withAuthors(Comment::query()->where('activityId', $id)->where('kind', 'MANUAL')->orderBy('createdAt')->get());
    }

    public function historyOf(string $id): array
    {
        $this->findVisible($id);

        return $this->withAuthors(Comment::query()->where('activityId', $id)->where('kind', 'AUTOMATIC')->orderByDesc('createdAt')->limit(300)->get());
    }

    /** @param array{text: string, mentions: list<string>} $b */
    public function addComment(string $id, array $b): array
    {
        $a = $this->findVisible($id);
        $tenantId = Ctx::tenantId();
        $mentions = Membership::admin()->where('tenantId', $tenantId)->whereIn('userId', $b['mentions'])->where('status', 'ACTIVE')->pluck('userId')->all();
        $me = Ctx::userId();
        $author = $this->actorName();
        // Registro não tem categoria própria de aviso (ALERT_CATEGORY_OF): o comentário sai como tarefa, a mesma preferência `comments`.
        $category = ActivityUtils::ALERT_CATEGORY_OF[$a->type] ?? 'TASK';
        $link = ActivityUtils::activityLink($a->id, $a->type);
        $others = array_values(array_unique(array_filter(
            [...ActivityUtils::responsibleUserIds($a->responsibleId, $a->responsibleTeamId), $a->createdById, ...$a->participants->pluck('userId')->all()],
            static fn ($u) => $u !== $me && ! in_array($u, $mentions, true),
        )));
        // Comentário e avisos no mesmo commit: uma falha ao avisar não deixa o comentário gravado para ser repetido.
        // SSE e e-mail dos avisos saem só depois do commit.
        $afterCommit = [];
        $c = Db::tx(function () use ($a, $b, $mentions, $me, $author, $category, $link, $others, $tenantId, &$afterCommit) {
            $c = Comment::query()->create(['activityId' => $a->id, 'authorId' => Ctx::userId(), 'kind' => 'MANUAL', 'text' => $b['text'], 'mentions' => $mentions]);
            if ($mentions !== []) {
                $this->alerts->notifyInTransaction(array_values(array_filter($mentions, static fn ($u) => $u !== $me)), ['tenantId' => $tenantId, 'category' => $category, 'title' => "$author mencionou você em um comentário", 'body' => $a->title.': '.mb_substr($b['text'], 0, 200), 'link' => $link, 'prefKey' => 'comments', 'activityId' => $a->id], 'pgsql', $afterCommit);
            }
            if ($others !== []) {
                $this->alerts->notifyInTransaction($others, ['tenantId' => $tenantId, 'category' => $category, 'title' => 'Novo comentário em "'.mb_substr($a->title, 0, 80).'"', 'body' => "$author: ".mb_substr($b['text'], 0, 200), 'link' => $link, 'prefKey' => 'comments', 'activityId' => $a->id], 'pgsql', $afterCommit);
            }

            return $c;
        });
        foreach ($afterCommit as $after) {
            try {
                $after();
            } catch (Throwable $error) {
                Log::warning("Comentário {$c->id}: aviso pós-commit: ".$error->getMessage());
            }
        }

        return $this->withAuthors([$c])[0];
    }

    /** Comentários e menções recentes em atividades em que o usuário está envolvido (painel do header). */
    public function recentComments(): array
    {
        $m = Ctx::member();
        $me = $m->userId;
        $rows = Comment::query()->where('kind', 'MANUAL')->where('authorId', '!=', $me)
            ->whereHas('activity', static fn ($a) => $a->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere($m)))
            ->where(static fn ($or) => $or->whereRaw('? = ANY("mentions")', [$me])
                ->orWhereHas('activity', ActivityUtils::myResponsibleWhere($m))
                ->orWhereHas('activity', static fn ($a) => $a->where('createdById', $me))
                ->orWhereHas('activity', static fn ($a) => $a->whereHas('participants', static fn ($p) => $p->where('userId', $me))))
            ->orderByDesc('createdAt')->limit(30)->with('activity:id,title,type')->get();

        return array_map(static fn (array $r) => $r + ['mentioned' => in_array($me, $r['mentions'], true)], $this->withAuthors($rows));
    }

    // ---------------------------------------------------------------- workflows

    public function applyWorkflow(string $id, string $workflowId): array
    {
        $m = Ctx::member();
        $a = $this->findVisible($id);
        $this->assertInvolvedOrEditor($a);
        $wf = Workflow::query()->where('id', $workflowId)->with(['steps' => static fn ($q) => $q->orderBy('position')])->first();
        if (! $wf) {
            throw Errors::field('workflowId', 'Workflow não encontrado.');
        }
        $dates = $this->holidays->computeDates(
            $wf->steps->map(static fn ($s) => ['offsetSign' => $s->offsetSign, 'offsetDays' => $s->offsetDays, 'businessDays' => $s->businessDays, 'baseDate' => $s->baseDate])->all(),
            ActivityUtils::isoOf($a->dueDate),
        );
        $defaultLists = TaskList::query()->where('isDefault', true)->pluck('id', 'ownerId')->all();
        $created = [];
        $placement = ActivityUtils::defaultKanbanPlacements();
        foreach ($wf->steps as $i => $s) {
            $responsibleId = match (true) {
                $s->responsibleMode === 'CREATOR' => $m->userId,
                $s->responsibleMode === 'SPECIFIC_USER' && Js::truthy($s->responsibleUserId) => $s->responsibleUserId,
                default => $a->responsibleId,
            };
            // Sem usuário definido pelo passo, a atividade criada fica com a equipe responsável da atividade de origem.
            $responsibleTeamId = $responsibleId ? null : $a->responsibleTeamId;
            $type = $s->type;
            if ($type === 'HEARING' && ! $a->matterId) {
                $type = 'TASK';
            }
            if (! Permissions::canCreateActivity($m, $type)) {
                $type = 'TASK';
            }
            $date = $dates[$i];
            $startAt = $type === 'EVENT' || $type === 'HEARING' ? ActivityUtils::spDayStart($date)->addHours(9) : null;
            $child = Activity::query()->create(array_merge(
                ['type' => $type, 'title' => $s->title],
                $type === 'TASK' ? TaskTitle::registerTaskTitle(Ctx::tenantId(), $s->title) : [],
                [
                    'priority' => $s->priority,
                    'status' => 'OPEN',
                    'dueDate' => ActivityUtils::pureDate($date),
                    'startAt' => $startAt,
                    'endAt' => $startAt ? $startAt->copy()->addHour() : null,
                    'responsibleId' => $responsibleId,
                    'responsibleTeamId' => $responsibleTeamId,
                    'createdById' => $m->userId,
                    'taskListId' => ($responsibleId ? ($defaultLists[$responsibleId] ?? null) : null) ?? $a->taskListId ?? ($defaultLists[$m->userId] ?? null),
                    'matterId' => $a->matterId,
                    'restrictedMatterId' => $a->restrictedMatterId,
                    'consultationId' => $a->consultationId,
                    'parentActivityId' => $a->id,
                ],
                $placement(),
            ));
            $created[] = $child->id;
            $this->history($child->id, $this->actorName()." criou a tarefa pelo workflow \"{$wf->title}\".");
            $this->notifyResponsible($child, 'Uma atividade foi delegada a você');
        }
        $this->history($a->id, $this->actorName()." aplicou o workflow \"{$wf->title}\" (".count($created).' atividade(s)).');

        return ['created' => count($created), 'ids' => $created, 'dates' => $dates];
    }

    // ---------------------------------------------------------------- relatórios

    /** Linhas da planilha de atividades (rowsForReport do controller original). @param array<string, mixed> $q @return list<array<string, string>> */
    public function rowsForReport(array $q): array
    {
        ['items' => $items] = $this->list(['view' => 'calendar'] + $q);
        $ids = array_values(array_unique(array_filter(array_column($items, 'responsibleId'))));
        $name = $ids ? User::admin()->whereIn('id', $ids)->pluck('name', 'id')->all() : [];

        return array_map(static fn (array $a) => [
            'type' => Enums::ACTIVITY_TYPE_LABEL[$a['type']],
            'title' => $a['title'],
            'start' => $a['startAt'] ? Reports::fmtDateTime($a['startAt']) : Reports::fmtDate($a['dueDate']),
            'end' => $a['endAt'] ? Reports::fmtDateTime($a['endAt']) : '',
            'responsible' => $a['responsibleTeam'] ? 'Equipe '.$a['responsibleTeam']['name'] : ($name[$a['responsibleId'] ?? ''] ?? ''),
            'matter' => $a['matter']['title'] ?? $a['consultation']['subject'] ?? '',
            'status' => $a['overdue'] ? 'Atrasada' : Enums::ACTIVITY_STATUS_LABEL[$a['status']],
        ], $items);
    }

    /** @param array<string, mixed> $q */
    public function exportXlsx(array $q): string
    {
        return Reports::buildXlsx('Atividades', [
            ['header' => 'Tipo', 'key' => 'type', 'width' => 12],
            ['header' => 'Título', 'key' => 'title', 'width' => 48],
            ['header' => 'Início', 'key' => 'start', 'width' => 18],
            ['header' => 'Fim', 'key' => 'end', 'width' => 18],
            ['header' => 'Responsável', 'key' => 'responsible', 'width' => 26],
            ['header' => 'Processo', 'key' => 'matter', 'width' => 40],
            ['header' => 'Status', 'key' => 'status', 'width' => 14],
        ], $this->rowsForReport($q));
    }
}
