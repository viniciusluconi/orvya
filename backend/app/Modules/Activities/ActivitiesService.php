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
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Core\Shared\Schemas\Activities;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Core\Support\Reports;
use App\Core\Support\Sanitize;
use App\Models\Activity;
use App\Models\ActivityAttachment;
use App\Models\ActivityParticipant;
use App\Models\ActivitySeries;
use App\Models\ActivityTitleItem;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\StakeholderRole;
use App\Models\TaskList;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Models\UserPreference;
use App\Models\Workflow;
use App\Modules\Alerts\AlertMail;
use App\Modules\Alerts\AlertsService;
use App\Modules\Alerts\HearingFeedback;
use App\Modules\Matters\MattersUtil;
use Closure;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Str;
use Ramsey\Uuid\Uuid;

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

    /** Campos da ocorrência guardados no modelo da série; responsável e vínculos têm coluna própria (ActivitySeries). */
    private const TEMPLATE_FIELDS = [
        'type', 'title', 'titleItemId', 'description', 'priority', 'allDay', 'location', 'modality', 'meetingUrl', 'alertAmount', 'alertUnit',
        'externalEmails', 'createdById', 'taskListId', 'descriptionUpdatedAt', 'descriptionUpdatedById',
    ];

    /** Campos que "esta e as próximas" leva às seguintes quando mudaram; data, vínculos e envolvidos têm regra própria. */
    private const FOLLOWING_FIELDS = [
        'title', 'titleItemId', 'description', 'priority', 'allDay', 'location', 'modality', 'meetingUrl', 'alertAmount', 'alertUnit', 'externalEmails',
        'taskListId', 'responsibleId', 'responsibleTeamId',
    ];

    /** Campos acompanhados no Histórico de alterações, na ordem do texto. */
    private const TRACKED = [
        ['key' => 'title', 'label' => 'o título', 'kind' => null],
        ['key' => 'description', 'label' => 'as observações', 'kind' => 'skip'],
        ['key' => 'dueDate', 'label' => 'a data', 'kind' => 'date'],
        ['key' => 'allDay', 'label' => '“Dia inteiro”', 'kind' => 'flag'],
        ['key' => 'startAt', 'label' => 'o início', 'kind' => 'instant'],
        ['key' => 'endAt', 'label' => 'o término', 'kind' => 'instant'],
        ['key' => 'responsibleId', 'label' => 'o responsável', 'kind' => 'responsible'],
        ['key' => 'priority', 'label' => 'a prioridade', 'kind' => 'priority'],
        ['key' => 'location', 'label' => 'o local', 'kind' => null],
        ['key' => 'modality', 'label' => 'a modalidade', 'kind' => 'modality'],
        ['key' => 'meetingUrl', 'label' => 'o link da sala virtual', 'kind' => null],
        ['key' => 'matterId', 'label' => 'o processo/caso', 'kind' => 'skip'],
        ['key' => 'consultationId', 'label' => 'o atendimento', 'kind' => 'skip'],
        ['key' => 'taskListId', 'label' => 'a lista de tarefas', 'kind' => 'skip'],
        ['key' => 'participantIds', 'label' => 'os envolvidos', 'kind' => 'list'],
        ['key' => 'alertAmount', 'label' => 'o alerta', 'kind' => 'alert'],
        ['key' => 'recurrenceRule', 'label' => 'a recorrência', 'kind' => 'skip'],
        ['key' => 'recurrenceUntil', 'label' => 'o fim da recorrência', 'kind' => 'date'],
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
            // O juízo vai para a terceira linha das listas (Área de trabalho, Agenda) e para o detalhe.
            'matter:id,title,type,cnjNumber,courtDivision',
            'consultation:id,subject',
        ];
    }

    private static function listQuery(): Builder
    {
        return Activity::query()->with(self::listWith());
    }

    private static function versionConflict(int $version): AppError
    {
        return Errors::conflict('VERSION_CONFLICT', 'Esta atividade foi alterada por outra pessoa. Recarregue para ver a versão mais recente.', ['version' => $version]);
    }

    /** Versão do cabeçalho `If-Match`; nulo sem ele ou quando não é um número. */
    private static function expectedVersion(?string $ifMatch): ?float
    {
        $version = Js::truthy($ifMatch) ? Js::number(str_replace('"', '', (string) preg_replace('~^W/~', '', (string) $ifMatch))) : null;

        return $version !== null && is_finite($version) ? $version : null;
    }

    /** Registro só muda pelo próprio formulário: não tem conclusão, data de vencimento nem workflows. */
    private static function assertNotRecord(Activity $a): void
    {
        if ($a->type === 'RECORD') {
            throw Errors::rule('RECORD_READONLY', 'Registros não têm conclusão nem prazo. Use “Editar” para alterar o registro.');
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
        unset($row['participants'], $row['restrictedMatterId'], $row['seriesId']);
        $row['dueDate'] = $due;
        $row['recurrenceUntil'] = ActivityUtils::isoOf($a->recurrenceUntil);
        $row['participantIds'] = $a->relationLoaded('participants') ? $a->participants->pluck('userId')->all() : [];
        $row['overdue'] = $a->status === 'OPEN' && $due !== null && $due < $today;

        return $row;
    }

    public function findVisible(string $id, array $opts = []): Activity
    {
        $m = Ctx::member();
        $query = Activity::query()->where('id', $id)->with('participants')->where(ActivityUtils::visibleActivityWhere($m));
        if (($opts['deleted'] ?? false) !== 'any') {
            ! empty($opts['deleted']) ? $query->whereNotNull('deletedAt') : $query->whereNull('deletedAt');
        }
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
     * Dos usuários informados, os integrantes ativos, dizendo se cada um vê uma atividade com estes vínculos: a quem não vê
     * não chega aviso, lembrete nem resumo, e a atividade nem abre.
     *
     * @param  list<string|null>  $userIds
     * @return array<string, bool>
     */
    private function whoSees(array $userIds, ?string $matterId, ?string $consultationId): array
    {
        $userIds = array_values(array_unique(array_filter($userIds, Js::truthy(...))));
        if ($userIds === []) {
            return [];
        }
        $matter = $matterId ? Matter::query()->where('id', $matterId)->first() : null;
        $teams = TeamMember::query()->whereIn('userId', $userIds)->get(['userId', 'teamId']);
        $members = Membership::admin()->where('tenantId', Ctx::tenantId())->whereIn('userId', $userIds)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('user', static fn ($q) => $q->where('isActive', true))->get();
        $sees = [];
        foreach ($members as $member) {
            $ctx = MemberCtx::from($member, $teams->where('userId', $member->userId)->pluck('teamId')->values()->all());
            $sees[$member->userId] = (! $matter || Permissions::canViewMatter($ctx, $matter))
                && (! $consultationId || Consultation::query()->where('id', $consultationId)->where(ActivityUtils::visibleConsultationWhere($ctx))->exists());
        }

        return $sees;
    }

    /**
     * Valida referências (responsável, envolvidos, lista, processo, atendimento, pai).
     *
     * @param  array<string, mixed>  $a
     * @param  string|null  $restrictedMatterId  processo restrito de que a atividade foi solta, que continua valendo
     */
    private function assertRefs(MemberCtx $m, array $a, ?Closure $changed = null, ?string $restrictedMatterId = null): void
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
        // Vincular à publicação expõe que ela existe e conta no painel de publicações: exige o mesmo acesso.
        if ($has('sourcePublicationId') && $changed('sourcePublicationId')) {
            if (! Permissions::can($m, 'publications.access')) {
                throw Errors::forbidden('Seu perfil não permite vincular publicações.');
            }
            if (! Publication::query()->where('id', $a['sourcePublicationId'])->exists()) {
                throw Errors::field('sourcePublicationId', 'Publicação não encontrada.');
            }
        }
        $this->assertSeen($a, $changed, $restrictedMatterId);
    }

    /**
     * Quem responde pela atividade ou se envolve nela precisa vê-la: em processo ou atendimento restrito, ficaria com um
     * prazo que não abre nem avisa. Vale para a pessoa que entra e, quando o vínculo muda, para todos.
     *
     * @param  array<string, mixed>  $a
     */
    private function assertSeen(array $a, Closure $changed, ?string $restrictedMatterId): void
    {
        $matterId = Js::truthy($a['matterId'] ?? null) ? $a['matterId'] : $restrictedMatterId;
        $consultationId = Js::truthy($a['consultationId'] ?? null) ? $a['consultationId'] : null;
        $linked = $changed('matterId') || $changed('consultationId');
        $people = static fn (string $key) => $linked || $changed($key) ? array_values(array_filter((array) ($a[$key] ?? []), Js::truthy(...))) : [];
        $responsible = $people('responsibleId');
        $participants = $people('participantIds');
        $team = $responsible === [] && $people('responsibleTeamId') !== [] ? ActivityUtils::responsibleUserIds(null, $a['responsibleTeamId']) : [];
        $sees = $this->whoSees([...$responsible, ...$participants, ...$team], $matterId, $consultationId);
        // Na fila, a tarefa que ninguém da equipe vê espera o gestor, que a tira de lá (TeamQueuesService::distribute).
        if ($team !== [] && array_filter($sees, static fn (bool $seen, string $userId) => $seen && in_array($userId, $team, true), ARRAY_FILTER_USE_BOTH) === []
            && ! TaskList::query()->where('id', $a['taskListId'] ?? null)->where('teamId', $a['responsibleTeamId'])->exists()) {
            throw Errors::field('responsibleId', 'Nenhum membro ativo da equipe vê a atividade (processo ou atendimento restrito).');
        }
        foreach (['responsibleId' => $responsible, 'participantIds' => $participants] as $path => $ids) {
            $blind = array_values(array_filter($ids, static fn (string $userId) => ($sees[$userId] ?? true) === false));
            if ($blind !== []) {
                $names = array_values($this->userNames($blind));
                sort($names);
                $last = array_pop($names);
                throw Errors::field($path, ($names === [] ? "$last não vê" : implode(', ', $names)." e $last não veem").' a atividade (processo ou atendimento restrito).');
            }
        }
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
            // Virtual ou Semipresencial: só o link da sala virtual; o local fica vazio (e vice-versa).
            'location' => $online ? null : ($a['location'] ?? null),
            'modality' => $modality,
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
            'recurrenceRule' => $a['recurrenceRule'] ?? null,
            'recurrenceUntil' => $has('recurrenceUntil') ? ActivityUtils::pureDate($a['recurrenceUntil']) : null,
            'sourcePublicationId' => $a['sourcePublicationId'] ?? null,
            'sourceMovementId' => $a['sourceMovementId'] ?? null,
        ];
    }

    /**
     * Quem alterou as observações e quando, mostrado ao lado delas nas listas e na atividade. Só muda quando o texto
     * muda; observações apagadas ficam sem autor.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private static function stampDescription(array $data, ?Activity $before): array
    {
        if (! array_key_exists('description', $data)) {
            return $data;
        }
        $text = trim((string) $data['description']);
        if ($before !== null && $text === trim((string) $before->description)) {
            return $data;
        }
        if ($text === '') {
            return $data + ['descriptionUpdatedAt' => null, 'descriptionUpdatedById' => null];
        }

        return $data + ['descriptionUpdatedAt' => Carbon::now(), 'descriptionUpdatedById' => Ctx::get()->userId];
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
            // Registros só aparecem na aba Atividades do processo (fora da agenda e da área de trabalho).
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
            if ($has('mine')) {
                $w->where(static fn ($or) => $or->where(ActivityUtils::myResponsibleWhere($m))->orWhereHas('taskList', static fn ($t) => $t->where('ownerId', $m->userId)->whereNull('teamId')));
            }
            if ($has('unassigned')) {
                $w->whereNull('responsibleId');
            }
            $term = isset($q['q']) ? Js::trim((string) $q['q']) : '';
            if ($term !== '') {
                // Prisma envia o termo sem escapar: `%` e `_` continuam sendo curingas, como no original.
                $like = "%$term%";
                $w->where(static fn ($or) => $or->whereRaw(Db::textLike('title'), [$like])->orWhereRaw(Db::textLike('description'), [$like])->orWhereRaw(Db::textLike('location'), [$like])
                    ->orWhereHas('matter', static fn ($r) => $r->whereRaw(Db::textLike('title'), [$like]))
                    ->orWhereHas('consultation', static fn ($r) => $r->whereRaw(Db::textLike('subject'), [$like])));
            }
            $from = isset($q['from']) && $q['from'] !== '' ? substr($q['from'], 0, 10) : null;
            $to = isset($q['to']) && $q['to'] !== '' ? substr($q['to'], 0, 10) : null;
            if ($from !== null || $to !== null) {
                $range = static function ($r) use ($from, $to) {
                    if ($from !== null) {
                        // O evento de vários dias começado antes ainda conta enquanto não termina.
                        $dayStart = ActivityUtils::spDayStart($from);
                        $r->where(static fn ($or) => $or->where('dueDate', '>=', ActivityUtils::pureDate($from))->orWhere('endAt', '>', $dayStart)
                            ->orWhere(static fn ($all) => $all->where('allDay', true)->where('endAt', $dayStart)));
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

    /** @param bool $grouped abertas, concluídas e canceladas em blocos, como nas listas do Início; o relatório não os mostra */
    private function applyOrder(Builder $query, ?string $sort, string $view, bool $grouped = true): Builder
    {
        if ($view === 'calendar') {
            return $query->orderByRaw('"dueDate" ASC NULLS LAST')->orderBy('allDay', 'desc')->orderByRaw('"startAt" ASC NULLS FIRST')->orderBy('title')->orderBy('id');
        }
        [$field, $dir] = array_pad(explode(':', $sort ?? ''), 2, null);
        $d = $dir === 'desc' ? 'desc' : 'asc';
        if ($grouped) {
            $query->orderBy('status');
        }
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
            ->with(['matter.parties' => static fn ($q) => $q->orderBy('id')->select(['id', 'matterId', 'roleId', 'contactId', 'pole']), 'matter.parties.contact:id,name'])
            ->first();
        $parties = $full?->matter?->parties;
        $roleIds = $parties ? $parties->pluck('roleId')->filter()->unique()->values()->all() : [];
        $roleNames = $roleIds ? StakeholderRole::query()->whereIn('id', $roleIds)->pluck('name', 'id')->all() : [];
        $attachments = ActivityAttachment::query()->where('activityId', $id)->orderBy('createdAt')->orderBy('id')->get(ActivityAttachmentsService::ATTACHMENT_SELECT);
        $breadcrumbs = [];
        if ($full?->matter) {
            $breadcrumbs[] = ['id' => $full->matter->id, 'title' => $full->matter->title, 'type' => $full->matter->type];
        }
        if ($full?->consultation) {
            $breadcrumbs[] = ['id' => $full->consultation->id, 'title' => $full->consultation->subject, 'type' => 'CONSULTATION'];
        }
        $today = ActivityUtils::spToday();
        $out = $this->out($full, $today);
        if ($full?->matter) {
            $matter = $full->matter->toArray();
            $matter['parties'] = $full->matter->parties->map(static fn ($party) => [
                'contactName' => $party->contact->name,
                'roleName' => $party->roleId ? ($roleNames[$party->roleId] ?? null) : null,
                'pole' => $party->pole ?? Matters::matterPartyPole($roleNames[$party->roleId ?? ''] ?? null),
            ])->all();
            $out['matter'] = $matter;
        } else {
            $out['matter'] = null;
        }

        $list = $a->taskListId ? TaskList::query()->where('id', $a->taskListId)->first(['id', 'ownerId', 'teamId', 'name']) : null;

        return $out + [
            // De quem é a lista: a da tarefa delegada não está entre as de quem a recebe. O nome só vai o da fila, que é da equipe.
            'taskList' => $list ? ['id' => $list->id, 'ownerId' => $list->ownerId, 'queueName' => $list->teamId ? $list->name : null] : null,
            'breadcrumbs' => $breadcrumbs,
            'attachments' => $attachments,
            // Documentos do Orvya anexados sem novo envio: só os que quem pede vê.
            'documents' => app(ActivityDocumentsService::class)->list($id),
            'permissions' => $this->perms($m, $a),
            'seriesId' => $a->seriesId ?? $a->recurrenceParentId ?? ($a->recurrenceRule ? $a->id : null),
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
        // Fila da equipe: a tarefa entra sem responsável, com a equipe da fila, até alguém pegar (TeamQueuesService).
        if ($input['type'] === 'TASK' && Js::truthy($input['taskListId'] ?? null)) {
            $queueTeam = TaskList::query()->where('id', $input['taskListId'])->value('teamId');
            if ($queueTeam !== null) {
                $input['responsibleId'] = null;
                $input['responsibleTeamId'] = $queueTeam;
            }
        }
        $this->assertRefs($m, $input);
        $data = self::stampDescription($this->dataOf($input['type'], $input), null);
        /** @var Activity $created */
        $created = $this->saveHearingSuggestion($input['type'], $input, null, function () use ($data, $input, $m) {
            return Db::tx(function () use ($data, $input, $m) {
                $row = Activity::query()->create(array_merge($data, [
                    'tenantId' => Ctx::tenantId(),
                    'title' => $input['title'],
                    'type' => $input['type'],
                    'status' => 'OPEN',
                    'createdById' => $m->userId,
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
        }, $before?->restrictedMatterId);

        return ['title' => $title, 'description' => $description, 'matterId' => $b['matterId'], 'responsibleId' => $responsibleId, 'startAt' => MattersUtil::localDateTime($b['date'], $b['time'] ?? null), 'allDay' => ! Js::truthy($b['time'] ?? null)];
    }

    /** Registro (igual ao andamento manual): sem conclusão, prazo, alertas nem notificações. @param array<string, mixed> $b */
    public function createRecord(array $b): array
    {
        $m = Ctx::member();
        $data = self::stampDescription($this->recordData($m, $b), null);
        $created = Activity::query()->create($data + ['tenantId' => Ctx::tenantId(), 'type' => 'RECORD', 'status' => 'OPEN', 'createdById' => $m->userId]);
        $this->history($created->id, $this->actorName().' criou o registro.');

        return $this->detail($created->id);
    }

    /** @param array<string, mixed> $b */
    public function updateRecord(string $id, array $b, ?string $ifMatch = null): array
    {
        $m = Ctx::member();
        $a = $this->findVisible($id);
        if ($a->type !== 'RECORD') {
            throw Errors::notFound('Registro não encontrado.');
        }
        if (! Permissions::canEditActivity($m, $this->ref($a))) {
            throw Errors::forbidden();
        }
        $expected = self::expectedVersion($ifMatch);
        if ($expected !== null && $expected != $a->version) {
            throw self::versionConflict($a->version);
        }
        $data = self::stampDescription($this->recordData($m, $b, $a), $a);
        // Sem a versão (aplicativos antigos), a última gravação continua valendo.
        $saved = Activity::query()->where('id', $a->id)->when($expected !== null, static fn ($q) => $q->where('version', $a->version))->update($data + ['version' => Database::raw('"version" + 1')]);
        if (! $saved) {
            throw self::versionConflict((int) Activity::query()->where('id', $a->id)->value('version'));
        }
        $this->history($a->id, $this->actorName().' editou o registro.');

        return $this->detail($a->id);
    }

    // ---------------------------------------------------------------- séries

    private static function lockSeries(string $seriesId): void
    {
        Db::app()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [Ctx::tenantId().":recurrence:$seriesId"]);
    }

    /** Guarda o modelo da série a partir da primeira ocorrência, que passa a ser só mais uma. Devolve o id da série. */
    private function startSeries(string $rootId): ?string
    {
        return Db::tx(function () use ($rootId) {
            self::lockSeries($rootId);
            /** @var Activity|null $root */
            $root = Activity::query()->where('id', $rootId)->with('participants')->first();
            if (! $root) {
                return null;
            }
            if ($root->seriesId !== null) {
                self::lockSeries($root->seriesId);
                $this->adoptOccurrences(ActivitySeries::query()->where('id', $root->seriesId)->firstOrFail());

                return $root->seriesId;
            }
            $base = $root->startAt ?? $root->dueDate;
            if (! $root->recurrenceRule || ! $base) {
                return null;
            }
            // Ocorrências de antes de a série ter modelo próprio.
            $members = static fn () => Activity::query()->where('recurrenceParentId', $rootId)->whereNull('seriesId');
            $last = $members()->max($root->startAt ? 'startAt' : 'dueDate');
            $template = $root->only(self::TEMPLATE_FIELDS);
            $template['descriptionUpdatedAt'] = $root->descriptionUpdatedAt ? Js::isoFromMs($root->descriptionUpdatedAt->getTimestampMs()) : null;
            $series = ActivitySeries::query()->create($root->only(['recurrenceRule', 'recurrenceUntil', 'startAt', 'endAt', 'dueDate', 'responsibleId', 'responsibleTeamId', 'matterId', 'restrictedMatterId', 'consultationId']) + [
                'tenantId' => Ctx::tenantId(),
                'lastAt' => $last ? Carbon::parse($last, 'UTC')->max($base) : $base,
                'template' => $template + ['participantIds' => $root->participants->pluck('userId')->all()],
            ]);
            $members()->update(['seriesId' => $series->id]);
            Activity::query()->where('id', $rootId)->update(['seriesId' => $series->id]);

            return $series->id;
        });
    }

    /** Ocorrências criadas sem a série, por uma volta à versão anterior, passam a fazer parte dela e não nascem de novo. */
    private function adoptOccurrences(ActivitySeries $series): void
    {
        $orphans = static fn () => Activity::query()->whereNull('seriesId')->whereIn('recurrenceParentId', Activity::query()->where('seriesId', $series->id)->select('id'));
        $last = $orphans()->max($series->startAt ? 'startAt' : 'dueDate');
        if ($orphans()->update(['seriesId' => $series->id]) && $last) {
            $series->update(['lastAt' => Carbon::parse($last, 'UTC')->max($series->lastAt)]);
        }
    }

    /** Série de que a ocorrência faz parte. */
    private function seriesOf(Activity $a): ?ActivitySeries
    {
        $id = $a->seriesId ?? ($a->recurrenceParentId || $a->recurrenceRule ? $this->startSeries($a->recurrenceParentId ?? $a->id) : null);

        return $id ? ActivitySeries::query()->where('id', $id)->first() : null;
    }

    /** Cria as próximas ocorrências da série que começa nesta atividade. Retorna quantas foram criadas. */
    public function materialize(string $rootId, ?string $tenantId = null, int $windowDays = 90): int
    {
        $tenantId ??= Ctx::tenantId();

        return Ctx::runAsTenant($tenantId, function () use ($rootId, $tenantId, $windowDays) {
            $seriesId = $this->startSeries($rootId);

            return $seriesId ? $this->continueSeries($seriesId, $tenantId, $windowDays) : 0;
        });
    }

    /**
     * Cria as ocorrências da série dentro da janela, a partir da última já criada: a excluída, a mudada de dia e a
     * expurgada não nascem de novo. Criação, edição e a rotina diária podem chegar juntas: a série fica travada.
     */
    public function continueSeries(string $seriesId, ?string $tenantId = null, int $windowDays = 90): int
    {
        $tenantId ??= Ctx::tenantId();

        return Ctx::runAsTenant($tenantId, fn () => Db::tx(function () use ($seriesId, $tenantId, $windowDays) {
            self::lockSeries($seriesId);
            $series = ActivitySeries::query()->where('id', $seriesId)->first();
            if ($series) {
                $this->adoptOccurrences($series);
            }
            $links = $series ? $this->seriesLinks($series) : null;
            $base = $series?->startAt ?? $series?->dueDate;
            if (! $series || $links === null || ! $base) {
                return 0;
            }
            $isInstant = (bool) $series->startAt;
            $limit = self::endOf(ActivityUtils::addDaysIso(ActivityUtils::spToday(), $windowDays), $isInstant);
            if ($series->recurrenceUntil) {
                $limit = $limit->min(self::endOf(ActivityUtils::isoOf($series->recurrenceUntil), $isInstant));
            }
            $dates = array_values(array_filter(ActivityUtils::occurrencesAfter($base, $series->recurrenceRule, $limit), static fn (Carbon $d) => $d->gt($series->lastAt)));
            if ($dates === []) {
                return 0;
            }
            $point = $isInstant ? 'startAt' : 'dueDate';
            $have = Activity::query()->where('seriesId', $series->id)->whereNull('deletedAt')->whereIn($point, $dates)->get([$point])
                ->mapWithKeys(static fn (Activity $e) => [$e->{$point}->getTimestampMs() => true])->all();
            $new = array_values(array_filter($dates, static fn (Carbon $d) => ! isset($have[$d->getTimestampMs()])));
            $this->createOccurrences($series, $links, $new, $isInstant, $tenantId);
            ActivitySeries::query()->where('id', $series->id)->update(['lastAt' => end($dates)]);

            return count($new);
        }));
    }

    /** Fim do dia (SP) para instantes; a própria data para datas puras. */
    private static function endOf(string $iso, bool $isInstant): Carbon
    {
        return $isInstant ? ActivityUtils::spDayStart($iso)->addMilliseconds(86400000 - 1) : ActivityUtils::pureDate($iso);
    }

    /**
     * Processo e atendimento das próximas ocorrências, com a mesma regra da exclusão deles: solta do processo, a
     * ocorrência continua restrita a quem o via, e prazo e audiência não nascem sem ele. Nulo: nada a criar agora.
     *
     * @return array{matterId: ?string, restrictedMatterId: ?string, consultationId: ?string}|null
     */
    private function seriesLinks(ActivitySeries $s): ?array
    {
        $restricted = $s->restrictedMatterId;
        $matter = $s->matterId ? Matter::query()->where('id', $s->matterId)->first(['id', 'visibility', 'judicialSecrecy', 'deletedAt']) : null;
        $matterId = $matter && ! $matter->deletedAt ? $matter->id : null;
        if ($matterId !== null && $restricted === $matterId) {
            $restricted = null;
        } elseif ($matter?->deletedAt && ($matter->visibility !== 'PUBLIC' || $matter->judicialSecrecy)) {
            $restricted = $matter->id;
        }
        $consultation = $s->consultationId ? Consultation::query()->where('id', $s->consultationId)->first(['id', 'matterId', 'restrictedMatterId', 'deletedAt']) : null;
        if ($consultation?->deletedAt && $s->matterId === null) {
            $restricted ??= $consultation->matterId ?? $consultation->restrictedMatterId;
        }
        // Fica guardado enquanto o registro ainda está na lixeira: depois do expurgo, não há de onde ler a restrição.
        if ($restricted !== $s->restrictedMatterId) {
            ActivitySeries::query()->where('id', $s->id)->update(['restrictedMatterId' => $restricted]);
        }
        if ($s->matterId !== null && $matterId === null && in_array($s->template['type'], ['DEADLINE', 'HEARING'], true)) {
            return null;
        }
        if ($restricted !== null && ! Matter::query()->where('id', $restricted)->exists()) {
            return null;
        }

        return ['matterId' => $matterId, 'restrictedMatterId' => $restricted, 'consultationId' => $consultation?->id];
    }

    /**
     * Quem responde pelas próximas ocorrências. Quem saiu do escritório ou não vê a atividade não recebe aviso nem
     * resumo: passa para a equipe, quem criou a série ou o titular do escritório.
     *
     * @param  array<string, bool>  $sees
     * @return array{0: ?string, 1: ?string, 2: bool} usuário, equipe e se mudou em relação ao modelo
     */
    private function seriesResponsible(ActivitySeries $s, array $sees): array
    {
        $able = static fn (?string $userId) => $userId !== null && ($sees[$userId] ?? false);
        if ($able($s->responsibleId)) {
            return [$s->responsibleId, null, false];
        }
        if ($s->responsibleId === null && $s->responsibleTeamId && Team::query()->where('id', $s->responsibleTeamId)->has('members')->exists()) {
            return [null, $s->responsibleTeamId, false];
        }

        return [$able($s->template['createdById']) ? $s->template['createdById'] : Tenant::admin()->where('id', Ctx::tenantId())->value('ownerUserId'), null, true];
    }

    /**
     * @param  array{matterId: ?string, restrictedMatterId: ?string, consultationId: ?string}  $links
     * @param  list<Carbon>  $dates
     */
    private function createOccurrences(ActivitySeries $series, array $links, array $dates, bool $isInstant, string $tenantId): void
    {
        if ($dates === []) {
            return;
        }
        $template = $series->template;
        $sees = $this->whoSees([$series->responsibleId, $template['createdById'], ...$template['participantIds']], $links['matterId'] ?? $links['restrictedMatterId'], $links['consultationId']);
        [$responsibleId, $responsibleTeamId, $moved] = $this->seriesResponsible($series, $sees);
        $copy = array_intersect_key($template, array_flip(self::TEMPLATE_FIELDS)) + $links + [
            'responsibleId' => $responsibleId, 'responsibleTeamId' => $responsibleTeamId, 'recurrenceRule' => $series->recurrenceRule, 'recurrenceUntil' => $series->recurrenceUntil,
        ];
        if ($template['titleItemId'] && ! ActivityTitleItem::query()->where('id', $template['titleItemId'])->exists()) {
            $copy['titleItemId'] = null;
        }
        if ($template['taskListId'] && ! TaskList::query()->where('id', $template['taskListId'])->exists()) {
            $copy['taskListId'] = null;
        }
        if ($template['type'] === 'TASK' && $copy['taskListId'] === null) {
            $owner = $responsibleId ?? $template['createdById'];
            $copy['taskListId'] = TaskList::query()->where('ownerId', $owner)->where('isDefault', true)->value('id') ?? self::defaultTaskList($owner);
        }
        $duration = $series->startAt && $series->endAt ? $series->endAt->getTimestampMs() - $series->startAt->getTimestampMs() : null;
        // Quem lê a primeira ocorrência como origem da série (apps e versão anterior) continua lendo enquanto ela existir.
        $parentId = Activity::query()->where('seriesId', $series->id)->whereNull('recurrenceParentId')->orderBy('createdAt')->value('id')
            ?? Activity::query()->where('seriesId', $series->id)->whereNotNull('recurrenceParentId')->value('recurrenceParentId');
        $rows = [];
        $parts = [];
        foreach ($dates as $d) {
            $id = (string) Str::uuid();
            $dueDate = $isInstant ? ActivityUtils::pureDate(ActivityUtils::spDateOf($d)) : $d;
            $rows[] = $copy + [
                'id' => $id,
                'tenantId' => $tenantId,
                'status' => 'OPEN',
                'startAt' => $isInstant ? $d : null,
                'endAt' => $isInstant && $duration !== null ? $d->copy()->addMilliseconds($duration) : null,
                'dueDate' => $dueDate,
                'alertAt' => ActivityUtils::computeAlertAt(['startAt' => $isInstant ? $d : null, 'dueDate' => $dueDate, 'alertAmount' => $template['alertAmount'], 'alertUnit' => $template['alertUnit']]),
                'recurrenceParentId' => $parentId,
                'seriesId' => $series->id,
            ];
            foreach ($template['participantIds'] as $participant) {
                if ($sees[$participant] ?? false) {
                    $parts[] = ['activityId' => $id, 'userId' => $participant, 'tenantId' => $tenantId];
                }
            }
        }
        Activity::insertRows($rows);
        if ($parts !== []) {
            ActivityParticipant::insertRows($parts);
        }
        if ($moved) {
            foreach ($rows as $row) {
                $this->history($row['id'], 'O responsável previsto na série não está ativo ou não vê a atividade; confira quem ficou com ela.');
            }
        }
    }

    /**
     * A pessoa pode mudar o modelo da série, de que nascem as próximas ocorrências?
     *
     * @param  'canEdit'|'canDelete'  $right
     */
    private function mayChangeSeries(MemberCtx $m, ActivitySeries $s, string $right): bool
    {
        return $this->perms($m, [
            'type' => $s->template['type'], 'createdById' => $s->template['createdById'], 'responsibleId' => $s->responsibleId,
            'responsibleTeamId' => $s->responsibleTeamId, 'participantIds' => $s->template['participantIds'],
        ])[$right] && ($this->whoSees([$m->userId], $s->matterId ?? $s->restrictedMatterId, $s->consultationId)[$m->userId] ?? false);
    }

    /** Ocorrências depois desta que a pessoa vê, travadas para a alteração. @return Collection<int, Activity> */
    private function followingOf(MemberCtx $m, Activity $a, ActivitySeries $series): Collection
    {
        $point = $a->startAt ? 'startAt' : 'dueDate';

        return Activity::query()->whereNull('deletedAt')->where('id', '!=', $a->id)->where('seriesId', $series->id)->where($point, '>', $a->{$point})
            ->where(ActivityUtils::visibleActivityWhere($m))->with('participants')->orderBy($point)->lockForUpdate()->get();
    }

    /** Ocorrências anteriores a esta passam a mostrar o novo fim da série. */
    private function closeEarlier(Activity $a, ActivitySeries $series, ?Carbon $until): void
    {
        $point = $a->startAt ? 'startAt' : 'dueDate';
        Activity::query()->where('seriesId', $series->id)->where('id', '!=', $a->id)->whereNull('deletedAt')->whereNotNull('recurrenceRule')->where($point, '<', $a->{$point})
            ->update(['recurrenceUntil' => $until]);
    }

    /** Dia anterior ao da ocorrência: o último em que a série encerrada nela ainda valeu. */
    private static function dayBefore(Activity $a): Carbon
    {
        return ($a->dueDate ?? ActivityUtils::pureDate(ActivityUtils::spDateOf($a->startAt)))->copy()->subDay();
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
        $expected = Js::truthy($ifMatch) ? self::expectedVersion($ifMatch) : ($body['version'] ?? null);
        if ($expected !== null && $expected != $a->version) {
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
        if ($a->type === 'TASK' && Js::truthy($patch['taskListId'] ?? null) && $patch['taskListId'] !== $a->taskListId) {
            $patch = array_merge($patch, $this->queueMove($a, $patch));
        }
        // Fora de evento, o formulário não mostra a recorrência e a envia sempre sem o fim: com a mesma regra, o fim fica.
        if ($a->type !== 'EVENT' && ($patch['recurrenceRule'] ?? null) === $a->recurrenceRule && ! Js::truthy($patch['recurrenceUntil'] ?? null)) {
            unset($patch['recurrenceUntil']);
        }
        $changed = static function (string $k) use (&$patch, $current) {
            return array_key_exists($k, $patch) && json_encode($patch[$k]) !== json_encode($current[$k] ?? null);
        };
        $merged = array_merge($current, $patch);
        // O que já faltava antes (tarefa antiga sem lista, por exemplo) não impede mudar outro campo.
        $known = array_column(Activities::validateActivityByType($a->type, $current), 'message', 'path');
        $issues = array_values(array_filter(Activities::validateActivityByType($a->type, $merged), static fn (array $issue) => $issue['path'] === 'recurrenceUntil'
            // Uma ocorrência sozinha pode passar do fim da série: responde por ele quem mexe na recorrência ou leva a série.
            ? $changed('recurrenceUntil') || $changed('recurrenceRule') || ($scope === 'following' && ! isset($known['recurrenceUntil']))
            : ($known[$issue['path']] ?? null) !== $issue['message'] || $changed($issue['path'])));
        if ($issues !== []) {
            throw Errors::validation($issues);
        }
        // Registros antigos podem manter seu título; alterações exigem um item do catálogo.
        if (Js::truthy($patch['titleItemId'] ?? null) || $changed('titleItemId') || $changed('title')) {
            $this->resolveTitle($a->type, $merged);
            $patch['title'] = $merged['title'];
            $patch['titleItemId'] = $merged['titleItemId'];
        }
        $this->assertRefs($m, $merged, $changed, $a->restrictedMatterId);
        $series = $this->seriesOf($a);
        $recurrenceChanged = $changed('recurrenceRule') || $changed('recurrenceUntil');
        // Sem data, a ocorrência não tem próximas: "esta e as próximas" alcança só ela.
        $dated = ($a->startAt ?? $a->dueDate) !== null;
        if ($series && $scope === 'following') {
            if (! $dated && $recurrenceChanged) {
                throw Errors::rule('RECURRENCE_SCOPE', 'Esta ocorrência está sem data. Para mudar a recorrência da série, escolha uma ocorrência com data.');
            }
            if ($dated && Js::truthy($merged['recurrenceRule']) && ! Js::truthy($merged['startAt']) && ! Js::truthy($merged['dueDate'])) {
                throw Errors::field('dueDate', 'A série precisa de uma data. Para tirar a data só desta ocorrência, escolha “Somente esta”.');
            }
        }
        $extra = [];
        if ($series && $recurrenceChanged) {
            if ($scope !== 'following' && Js::truthy($merged['recurrenceRule'])) {
                throw Errors::rule('RECURRENCE_SCOPE', 'A recorrência vale para a série. Para mudá-la, escolha “Esta e as próximas”.');
            }
            if ($scope === 'following' && ! $this->mayChangeSeries($m, $series, 'canDelete')) {
                throw Errors::forbidden('Só quem criou a série ou um coordenador muda ou remove a recorrência.');
            }
            // Sem recorrência, a ocorrência sai da série e segue como atividade avulsa.
            if (! Js::truthy($merged['recurrenceRule'])) {
                $extra = ['seriesId' => null, 'recurrenceParentId' => null];
            }
        }
        $data = self::stampDescription($this->dataOf($a->type, $merged), $a);
        foreach (['startAt', 'dueDate', 'alertAmount', 'alertUnit'] as $k) {
            if ($changed($k)) {
                $extra['alertSentAt'] = null;
                break;
            }
        }
        $participantsChanged = array_key_exists('participantIds', $patch) && $changed('participantIds');
        // A gravação reescreve a linha a partir da leitura acima: só vale se ninguém a alterou no intervalo
        // (edição e conclusão incrementam a versão).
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
        $following = null;
        if ($scope === 'following' && $series && $dated) {
            $following = $this->applyToFollowing($m, $a, $updated, $series->id);
        } elseif (! $series && $updated->recurrenceRule) {
            $this->materialize($updated->id);
        }

        return $this->detail($updated->id) + ($following ? ['following' => $following] : []);
    }

    /**
     * Mudança de lista que entra ou sai de uma fila da equipe: ao entrar, a tarefa fica sem responsável e com a equipe,
     * como na criação; ao sair sem que ninguém a tenha pegado, passa para o dono da lista.
     *
     * @param  array<string, mixed>  $patch
     * @return array<string, mixed>
     */
    private function queueMove(Activity $a, array $patch): array
    {
        $lists = TaskList::query()->whereIn('id', array_filter([$patch['taskListId'], $a->taskListId]))->get(['id', 'teamId', 'ownerId'])->keyBy('id');
        $to = $lists->get($patch['taskListId']);
        if ($to?->teamId) {
            return ['responsibleId' => null, 'responsibleTeamId' => $to->teamId];
        }
        $from = $a->taskListId ? $lists->get($a->taskListId) : null;
        $waiting = $from?->teamId && $a->responsibleId === null && $a->responsibleTeamId === $from->teamId;
        $chosen = Js::truthy($patch['responsibleId'] ?? null) || ($patch['responsibleTeamId'] ?? $a->responsibleTeamId) !== $a->responsibleTeamId;

        return $to && $waiting && ! $chosen ? ['responsibleId' => $to->ownerId, 'responsibleTeamId' => null] : [];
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
                'flag' => $v ? 'sim' : 'não',
                default => (string) $v,
            };
        };
        $valueOf = static fn (array $t, array $f) => match ($t['kind']) {
            'responsible' => $responsibleOf($f),
            'alert' => empty($f['alertAmount']) ? null : $f['alertAmount'].' '.($f['alertUnit'] === 'HOURS' ? ($f['alertAmount'] === 1 ? 'hora' : 'horas') : ($f['alertAmount'] === 1 ? 'dia' : 'dias')),
            default => $f[$t['key']] ?? null,
        };
        foreach (self::TRACKED as $t) {
            $o = $valueOf($t, $current);
            $n = $valueOf($t, $afterFields);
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

    /**
     * Leva às próximas ocorrências só o que mudou nesta, e só às que a pessoa vê e pode editar; o modelo da série muda
     * junto, para valer também nas que ainda vão nascer.
     *
     * @return array{changed: int, removed: int, created: int, kept: int} `kept`: vistas, mas de outra pessoa
     */
    private function applyToFollowing(MemberCtx $m, Activity $a, Activity $updated, string $seriesId): array
    {
        $out = Db::tx(function () use ($m, $a, $updated, $seriesId) {
            self::lockSeries($seriesId);
            $series = ActivitySeries::query()->where('id', $seriesId)->firstOrFail();
            $rows = $this->followingOf($m, $a, $series);
            $editable = $rows->filter(fn (Activity $f) => $this->perms($m, $f)['canEdit'])->values();
            $out = ['changed' => 0, 'removed' => 0, 'created' => 0, 'kept' => $rows->count() - $editable->count()];

            $rule = $updated->recurrenceRule;
            $dayMoved = ActivityUtils::isoOf($a->dueDate) !== ActivityUtils::isoOf($updated->dueDate);
            $until = $updated->recurrenceUntil;
            $untilChanged = $rule !== null && ActivityUtils::isoOf($until) !== ActivityUtils::isoOf($a->recurrenceUntil);
            // Outra regra, ou "dias úteis" a partir de outro dia: as datas seguintes são outras.
            $rebuild = $rule !== null && ($rule !== $a->recurrenceRule || ($untilChanged && $rule !== $series->recurrenceRule) || ($rule === 'WEEKDAYS' && $dayMoved))
                && $this->mayChangeSeries($m, $series, 'canDelete');
            if ($rule === null || $rebuild || ($untilChanged && $until)) {
                $end = $rule !== null && ! $rebuild ? self::endOf(ActivityUtils::isoOf($until), (bool) $a->startAt) : null;
                [$drop, $editable] = $editable->partition(fn (Activity $f) => $f->status === 'OPEN' && $this->perms($m, $f)['canDelete'] && (! $end || ($f->startAt ?? $f->dueDate)->gt($end)))->all();
                Activity::query()->whereIn('id', $drop->pluck('id')->all())->update(['deletedAt' => Carbon::now()]);
                $out['removed'] = $drop->count();
            }
            $changed = $this->copyToFollowing($a, $updated, $series, $editable->values(), $rebuild || $rule === null);
            $out['changed'] = $changed ?? 0;
            $out['kept'] += $changed === null ? 0 : $editable->count() - $changed;

            if ($this->mayChangeSeries($m, $series, 'canEdit')) {
                $this->changeSeries($a, $updated, $series, $rebuild, $untilChanged);
            }

            return $out + ['redated' => $rebuild || $untilChanged];
        });
        $created = $this->continueSeries($seriesId);
        $out['created'] = $out['redated'] ? $created : 0;
        unset($out['redated']);
        $times = static fn (int $n, string $one, string $many) => $n === 1 ? "1 $one" : "$n $many";
        $lines = array_filter([
            $out['changed'] ? ($out['changed'] === 1 ? 'aplicou as alterações também à próxima ocorrência' : "aplicou as alterações também às {$out['changed']} próximas ocorrências") : null,
            $out['removed'] ? 'excluiu '.$times($out['removed'], 'ocorrência seguinte', 'ocorrências seguintes') : null,
            $out['created'] ? 'criou '.$times($out['created'], 'ocorrência', 'ocorrências').' pela nova recorrência' : null,
        ]);
        $kept = $out['kept'] ? ' '.($out['kept'] === 1 ? 'Uma ocorrência seguinte ficou como estava: é' : "{$out['kept']} ocorrências seguintes ficaram como estavam: são").' de outra pessoa ou de outro processo.' : '';
        if ($lines !== [] || $kept !== '') {
            $this->history($a->id, $this->actorName().' '.($lines === [] ? 'alterou só esta ocorrência' : implode('; ', $lines)).'.'.$kept);
        }

        return $out;
    }

    /**
     * Copia o que mudou de `$a` para `$updated` em cada ocorrência. O processo e o atendimento só mudam em quem tinha os
     * mesmos vínculos, e ninguém passa a responder por atividade que não vê.
     *
     * @param  Collection<int, Activity>  $rows
     * @return int|null quantas receberam tudo; nulo quando não há o que copiar
     */
    private function copyToFollowing(Activity $a, Activity $updated, ActivitySeries $series, Collection $rows, bool $keepDates): ?int
    {
        $plain = $this->changedFields($a, $updated);
        $linkMoved = $a->matterId !== $updated->matterId || $a->consultationId !== $updated->consultationId;
        [$added, $dropped] = $this->participantsDiff($a, $updated);
        $shift = $keepDates ? null : self::dateShift($a, $updated);
        $untilMoved = ! $keepDates && ActivityUtils::isoOf($a->recurrenceUntil) !== ActivityUtils::isoOf($updated->recurrenceUntil);
        if ($plain === [] && ! $linkMoved && $added === [] && $dropped === [] && $shift === null && ! $untilMoved) {
            return null;
        }
        $dates = $shift === null ? [] : self::movedDates($series, $shift);
        $newTeam = ActivityUtils::responsibleUserIds(null, $updated->responsibleTeamId);
        $people = array_values(array_unique([...$rows->pluck('responsibleId')->filter()->all(), ...$rows->flatMap(static fn (Activity $f) => $f->participants->pluck('userId'))->all(), ...$added, ...array_filter([$updated->responsibleId]), ...$newTeam]));
        $known = [];
        $sees = function (?string $matterId, ?string $consultationId) use (&$known, $people): array {
            return $known["$matterId|$consultationId"] ??= $this->whoSees($people, $matterId, $consultationId);
        };
        $changed = 0;
        foreach ($rows as $f) {
            $data = $plain;
            $whole = true;
            $participants = $f->participants->pluck('userId')->all();
            $matterId = $f->matterId ?? $f->restrictedMatterId;
            $consultationId = $f->consultationId;
            if ($linkMoved) {
                $same = $f->matterId === $a->matterId && $f->consultationId === $a->consultationId && $f->restrictedMatterId === $a->restrictedMatterId;
                $next = $sees($updated->matterId ?? $updated->restrictedMatterId, $updated->consultationId);
                $stay = [array_key_exists('responsibleId', $data) ? $data['responsibleId'] : $f->responsibleId, ...array_diff($participants, $dropped)];
                if ($same && array_filter($stay, static fn (?string $userId) => $userId !== null && ($next[$userId] ?? true) === false) === []) {
                    $data += ['matterId' => $updated->matterId, 'consultationId' => $updated->consultationId];
                    $matterId = $updated->matterId ?? $updated->restrictedMatterId;
                    $consultationId = $updated->consultationId;
                } else {
                    $whole = false;
                }
            }
            $able = $sees($matterId, $consultationId);
            if (array_key_exists('responsibleId', $data) || array_key_exists('responsibleTeamId', $data)) {
                $next = $updated->responsibleId ? [$updated->responsibleId] : $newTeam;
                if (array_filter($next, static fn (string $userId) => $able[$userId] ?? false) === []) {
                    unset($data['responsibleId'], $data['responsibleTeamId'], $data['taskListId']);
                    $whole = false;
                }
            }
            $data += $shift === null ? [] : self::shifted($f, $shift, $dates[($f->startAt ?? $f->dueDate)?->getTimestampMs()] ?? null);
            // Mesma regra da edição individual: aviso recalculado volta a poder ser enviado.
            $alertOf = static fn (array $over = []) => ActivityUtils::computeAlertAt(array_merge(['startAt' => $f->startAt, 'dueDate' => $f->dueDate, 'alertAmount' => $f->alertAmount, 'alertUnit' => $f->alertUnit], $over));
            $data['alertAt'] = $alertOf(array_intersect_key($data, array_flip(['startAt', 'dueDate', 'alertAmount', 'alertUnit'])));
            if ($data['alertAt']?->getTimestampMs() !== $alertOf()?->getTimestampMs()) {
                $data['alertSentAt'] = null;
            }
            if ($untilMoved && $f->recurrenceRule !== null) {
                $data['recurrenceUntil'] = $updated->recurrenceUntil;
            }
            Activity::query()->where('id', $f->id)->update(self::forUpdate(self::stampDescription($data, $f) + ['version' => Database::raw('"version" + 1')]));
            $next = array_values(array_unique([...array_diff($participants, $dropped), ...array_filter($added, static fn (string $userId) => $able[$userId] ?? false)]));
            if ($next !== $participants) {
                $this->syncParticipants($f->id, $next, true);
            }
            $changed += (int) $whole;
        }

        return $changed;
    }

    /** O mesmo no modelo da série, com o novo ritmo ou o novo fim quando mudaram. */
    private function changeSeries(Activity $a, Activity $updated, ActivitySeries $series, bool $rebuild, bool $untilChanged): void
    {
        $plain = $this->changedFields($a, $updated);
        [$added, $dropped] = $this->participantsDiff($a, $updated);
        $data = array_intersect_key($plain, array_flip(['responsibleId', 'responsibleTeamId']));
        $template = array_merge($series->template, array_diff_key($plain, $data));
        if (array_key_exists('description', $plain)) {
            $template['descriptionUpdatedAt'] = $updated->descriptionUpdatedAt ? Js::isoFromMs($updated->descriptionUpdatedAt->getTimestampMs()) : null;
            $template['descriptionUpdatedById'] = $updated->descriptionUpdatedById;
        }
        $template['participantIds'] = array_values(array_unique([...array_diff($template['participantIds'], $dropped), ...$added]));
        if ($a->matterId !== $updated->matterId || $a->consultationId !== $updated->consultationId) {
            // O processo excluído já se soltou das ocorrências, e a série ainda o guarda, para o caso de ser restaurado.
            $matterId = Matter::query()->where('id', $series->matterId)->whereNull('deletedAt')->value('id');
            $consultationId = Consultation::query()->where('id', $series->consultationId)->value('id');
            if ($matterId === $a->matterId && $consultationId === $a->consultationId) {
                $data += $updated->only(['matterId', 'restrictedMatterId', 'consultationId']);
            }
        }
        if ($updated->recurrenceRule === null || $rebuild) {
            $this->closeEarlier($a, $series, self::dayBefore($a));
            $data += $updated->recurrenceRule === null ? ['recurrenceUntil' => self::dayBefore($a)] : [
                'recurrenceRule' => $updated->recurrenceRule, 'recurrenceUntil' => $updated->recurrenceUntil, 'startAt' => $updated->startAt, 'endAt' => $updated->endAt,
                'dueDate' => $updated->dueDate, 'lastAt' => $updated->startAt ?? $updated->dueDate,
            ];
        } else {
            $shift = self::dateShift($a, $updated);
            if ($shift !== null) {
                $dates = self::movedDates($series, $shift);
                $data += self::shifted($series, $shift) + ['lastAt' => end($dates)];
            }
            if ($untilChanged) {
                // O que passou do fim, antigo ou novo, foi excluído: se a série se estender de novo, essas datas voltam a nascer.
                $ends = array_filter([$series->recurrenceUntil, $updated->recurrenceUntil]);
                $last = $data['lastAt'] ?? $series->lastAt;
                foreach ($ends as $end) {
                    $last = $last->min(self::endOf(ActivityUtils::isoOf($end), (bool) $series->startAt));
                }
                $data = ['recurrenceUntil' => $updated->recurrenceUntil, 'lastAt' => $last] + $data;
                $this->closeEarlier($a, $series, $updated->recurrenceUntil);
            }
        }
        if ($updated->recurrenceRule === null || $rebuild || $untilChanged) {
            $data += ['endings' => [], 'endedUntil' => null];
        }
        $series->fill($data + ['template' => $template])->save();
    }

    /** @return array<string, mixed> campos simples que mudaram, com o valor novo */
    private function changedFields(Activity $a, Activity $updated): array
    {
        $out = [];
        foreach (self::FOLLOWING_FIELDS as $key) {
            if ($a->{$key} !== $updated->{$key}) {
                $out[$key] = $updated->{$key};
            }
        }
        if (array_key_exists('responsibleId', $out) || array_key_exists('responsibleTeamId', $out)) {
            $out = $updated->only(['responsibleId', 'responsibleTeamId']) + $out;
        }

        return $out;
    }

    /** @return array{0: list<string>, 1: list<string>} envolvidos que entraram e que saíram */
    private function participantsDiff(Activity $a, Activity $updated): array
    {
        [$before, $after] = [$a->participants->pluck('userId')->all(), $updated->participants->pluck('userId')->all()];

        return [array_values(array_diff($after, $before)), array_values(array_diff($before, $after))];
    }

    /** @return array{ms: int, days: int, duration: ?int, allDay: ?bool}|null mudança de início (ou de data), a duração e o dia inteiro, quando mudaram */
    private static function dateShift(Activity $a, Activity $updated): ?array
    {
        [$from, $to] = $a->startAt && $updated->startAt ? [$a->startAt, $updated->startAt] : [$a->dueDate, $updated->dueDate];
        $ms = $from && $to ? $to->getTimestampMs() - $from->getTimestampMs() : 0;
        $allDay = $a->allDay !== $updated->allDay ? $updated->allDay : null;
        $length = static fn (Activity $x) => $x->startAt && $x->endAt ? $x->endAt->getTimestampMs() - $x->startAt->getTimestampMs() : null;
        $duration = $allDay !== null || $length($a) !== $length($updated) ? $length($updated) : null;
        $days = $a->dueDate && $updated->dueDate ? (int) $a->dueDate->diffInDays($updated->dueDate) : 0;

        return $ms === 0 && $duration === null && $allDay === null ? null : ['ms' => $ms, 'days' => $days, 'duration' => $duration, 'allDay' => $allDay];
    }

    /**
     * @param  array{ms: int, days: int, duration: ?int, allDay: ?bool}  $shift
     * @param  Carbon|null  $at  a data nova, quando já se sabe
     * @return array<string, Carbon|null>
     */
    private static function shifted(Activity|ActivitySeries $f, array $shift, ?Carbon $at = null): array
    {
        if (! $f->startAt) {
            return ['dueDate' => $at ?? $f->dueDate?->copy()->addMilliseconds($shift['ms'])];
        }
        $wasAllDay = (bool) ($f instanceof Activity ? $f->allDay : $f->template['allDay']);
        if ($at) {
            $start = $at;
        } elseif ($shift['allDay'] ?? $wasAllDay) {
            // Cada uma pode ter a própria hora: o que se move é o dia.
            $start = ActivityUtils::spDayStart(ActivityUtils::addDaysIso(ActivityUtils::spDateOf($f->startAt), $shift['days']));
        } elseif ($shift['allDay'] === false && ! $wasAllDay) {
            $start = $f->startAt->copy()->addDays($shift['days']);
        } else {
            $start = $f->startAt->copy()->addMilliseconds($shift['ms']);
        }
        $duration = $shift['duration'] ?? ($f->endAt ? $f->endAt->getTimestampMs() - $f->startAt->getTimestampMs() : null);

        return ['startAt' => $start, 'endAt' => $duration !== null ? $start->copy()->addMilliseconds($duration) : null, 'dueDate' => ActivityUtils::pureDate(ActivityUtils::spDateOf($start))];
    }

    /**
     * Datas já criadas da série, da primeira à última, com a data nova na mesma posição da regra. Do dia 31 para o 28, por
     * exemplo, a de 30 de abril vai para 28, e não para 27.
     *
     * @param  array{ms: int, days: int, duration: ?int, allDay: ?bool}  $shift
     * @return non-empty-array<int, Carbon>
     */
    private static function movedDates(ActivitySeries $series, array $shift): array
    {
        $base = $series->startAt ?? $series->dueDate;
        $moved = self::shifted($series, $shift);
        $next = $moved['startAt'] ?? $moved['dueDate'];
        $out = [$base->getTimestampMs() => $next];
        $old = ActivityUtils::occurrencesAfter($base, $series->recurrenceRule, $series->lastAt, PHP_INT_MAX);
        $new = ActivityUtils::occurrencesAfter($next, $series->recurrenceRule, $next->copy()->addYears(200), count($old));
        foreach ($old as $i => $date) {
            $out[$date->getTimestampMs()] = $new[$i];
        }

        return $out;
    }

    // ---------------------------------------------------------------- exclusão / lixeira

    public function remove(string $id, string $scope): array
    {
        $m = Ctx::member();
        $a = $this->findVisible($id);
        if (! Permissions::canDeleteActivity($m, $this->ref($a))) {
            throw Errors::forbidden();
        }
        $now = Carbon::now()->startOfSecond();
        $series = $scope === 'following' && ($a->startAt ?? $a->dueDate) ? $this->seriesOf($a) : null;
        $extra = Db::tx(function () use ($m, $a, $now, $series) {
            if ($series) {
                self::lockSeries($series->id);
                $series->refresh();
            }
            Activity::query()->where('id', $a->id)->update(['deletedAt' => $now]);
            if (! $series) {
                return 0;
            }
            $ids = $this->followingOf($m, $a, $series)->filter(fn (Activity $f) => $this->perms($m, $f)['canDelete'])->pluck('id')->all();
            Activity::query()->whereIn('id', $ids)->update(['deletedAt' => $now]);
            $ending = ['id' => $a->id, 'ids' => $ids, 'day' => null];
            // Encerra a série para que a rotina não gere novas ocorrências; o fim anterior fica para a restauração.
            if ($this->mayChangeSeries($m, $series, 'canDelete')) {
                $ending['day'] = ActivityUtils::isoOf(self::dayBefore($a));
            }
            $others = array_values(array_filter($series->endings, static fn (array $e) => $e['id'] !== $a->id));
            $this->setEndings($a, $series, [...$others, $ending]);

            return count($ids);
        });
        $this->history($a->id, $this->actorName().' excluiu a atividade'.($extra === 1 ? ' e a ocorrência seguinte' : ($extra ? " e as $extra ocorrências seguintes" : '')).'.');
        $this->audit->log(['action' => 'activity.delete', 'entity' => 'Activity', 'entityId' => $a->id, 'before' => ['title' => $a->title, 'type' => $a->type, 'scope' => $scope, 'following' => $extra]]);

        return ['deleted' => 1 + $extra];
    }

    /**
     * Grava as exclusões "esta e as próximas" ainda não desfeitas. A série termina na mais antiga delas; sem nenhuma, volta
     * ao fim que tinha antes.
     *
     * @param  list<array{id: string, ids: list<string>, day: ?string}>  $endings
     */
    private function setEndings(Activity $a, ActivitySeries $series, array $endings): void
    {
        $days = static fn (array $list) => array_filter(array_column($list, 'day'));
        [$before, $after] = [$days($series->endings), $days($endings)];
        $series->endings = $endings;
        if ($before !== $after) {
            $previous = $before === [] ? $series->recurrenceUntil : $series->endedUntil;
            $until = min(array_filter([ActivityUtils::isoOf($previous), ...$after]) ?: [null]);
            $series->fill(['recurrenceUntil' => $until ? ActivityUtils::pureDate($until) : null, 'endedUntil' => $after === [] ? null : $previous]);
            $this->closeEarlier($a, $series, $series->recurrenceUntil);
        }
        $series->save();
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
        $a = $this->findVisible($id, ['deleted' => 'any']);
        if (! Permissions::canDeleteActivity($m, $this->ref($a))) {
            throw Errors::forbidden();
        }
        $restored = Db::tx(function () use ($m, $a) {
            $series = $a->seriesId ? ActivitySeries::query()->where('id', $a->seriesId)->first() : null;
            if ($series) {
                self::lockSeries($series->id);
                $series->refresh();
            }
            // Já voltou, sozinha ou com a primeira do lote: não há o que fazer.
            if (Activity::query()->where('id', $a->id)->whereNotNull('deletedAt')->update(['deletedAt' => null, 'version' => Database::raw('"version" + 1')]) === 0) {
                return 0;
            }
            $ending = array_find($series->endings ?? [], static fn (array $e) => $e['id'] === $a->id);
            if (! $series || ! $ending) {
                return 1;
            }
            // Excluída com "esta e as próximas": as que saíram junto e ainda estão na lixeira voltam com ela.
            $ids = Activity::query()->whereIn('id', $ending['ids'])->where('seriesId', $series->id)->where('deletedAt', $a->deletedAt)
                ->where(ActivityUtils::visibleActivityWhere($m))->with('participants')->get()->filter(fn (Activity $f) => $this->perms($m, $f)['canDelete'])->pluck('id')->all();
            Activity::query()->whereIn('id', $ids)->update(['deletedAt' => null, 'version' => Database::raw('"version" + 1')]);
            if ($ending['day'] === null || $this->mayChangeSeries($m, $series, 'canDelete')) {
                $this->setEndings($a, $series, array_values(array_filter($series->endings, static fn (array $e) => $e['id'] !== $a->id)));
                if ($ending['day'] !== null && (! $series->recurrenceUntil || $series->recurrenceUntil->gt(self::dayBefore($a)))) {
                    Activity::query()->whereIn('id', [$a->id, ...$ids])->whereNotNull('recurrenceRule')->update(['recurrenceUntil' => $series->recurrenceUntil]);
                }
            }

            return 1 + count($ids);
        });
        if ($restored === 0) {
            return $this->detail($a->id) + ['restored' => 0];
        }
        $this->history($a->id, $this->actorName().($restored === 1 ? ' restaurou a atividade da lixeira.' : ' restaurou da lixeira a atividade e '.($restored === 2 ? 'a ocorrência seguinte' : 'as '.($restored - 1).' ocorrências seguintes').', excluída junto.'));
        $this->audit->log(['action' => 'activity.restore', 'entity' => 'Activity', 'entityId' => $a->id]);

        return $this->detail($a->id) + ['restored' => $restored];
    }

    // ---------------------------------------------------------------- status

    /** Antes de anexar os documentos do encerramento: se ele não vai valer, nada é gravado. */
    public function assertCanClose(string $id, string $status, ?string $result): void
    {
        $a = $this->findVisible($id);
        if ($a->status === $status) {
            $this->assertSameClosing($a, $result);
        }
    }

    /** Já encerrada assim: a repetição do mesmo pedido passa; um texto diferente não some sem aviso. */
    private function assertSameClosing(Activity $a, ?string $result): void
    {
        if ($a->status === 'OPEN' || ! Js::truthy($result) || Js::trim((string) $result) === Js::trim((string) $a->completionResult)) {
            return;
        }
        $who = $a->completedById === Ctx::userId() ? 'Você' : ($this->userNames([$a->completedById])[$a->completedById ?? ''] ?? 'Outra pessoa');
        $when = $a->completedAt ? ' em '.ActivityPrint::instant(Js::isoFromMs($a->completedAt->getTimestampMs()), self::reportZone()) : '';
        throw Errors::conflict('ALREADY_CLOSED', "$who já ".($a->status === 'DONE' ? 'concluiu' : 'cancelou')." esta atividade$when. O que você enviou agora não foi gravado: para acrescentar, use as observações ou reabra a atividade.");
    }

    /** @param array{result?: ?string, sourceMovementId?: ?string} $opts */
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
        if ($a->status === $status) {
            $this->assertSameClosing($a, $opts['result'] ?? null);

            return $this->detail($a->id);
        }
        $data = ['status' => $status, 'version' => Database::raw('"version" + 1')];
        if (Js::truthy($sourceMovementId)) {
            $data['sourceMovementId'] = $sourceMovementId;
        }
        $result = $opts['result'] ?? null;
        // Concluída ou cancelada: quem encerrou e quando (aparece ao lado do resultado ou do motivo). Os relatórios de
        // concluídas filtram pela situação, então o cancelamento não entra neles.
        if ($status === 'DONE' || $status === 'CANCELED') {
            $data += ['completedAt' => Carbon::now(), 'completedById' => $m->userId, 'completionResult' => $result];
        } else {
            $data += ['completedAt' => null, 'completedById' => null, 'completionResult' => null];
        }
        // Conclusões simultâneas: só a que muda o estado registra histórico e notifica.
        $count = Activity::query()->where('id', $a->id)->where('version', $a->version)->where('status', $a->status)->update($data);
        if (! $count) {
            $latest = $this->findVisible($id);
            if ($latest->status === $status) {
                $this->assertSameClosing($latest, $result);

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

    // ---------------------------------------------------------------- permissões de ações

    private function assertInvolvedOrEditor(Activity $a): void
    {
        self::assertNotRecord($a);
        $m = Ctx::member();
        $r = $this->ref($a);
        if (! Permissions::canEditActivity($m, $r) && ! Permissions::canCompleteActivity($m, $r)) {
            throw Errors::forbidden();
        }
    }

    // ---------------------------------------------------------------- histórico

    /** @param iterable<Comment> $rows @return list<array<string, mixed>> */
    private function withAuthors(iterable $rows): array
    {
        $rows = [...$rows];
        $names = $this->userNames(array_map(static fn (Comment $r) => $r->authorId, $rows));

        return array_map(static fn (Comment $r) => $r->toArray() + ['authorName' => $r->authorId ? ($names[$r->authorId] ?? null) : 'Sistema'], $rows);
    }

    public function historyOf(string $id): array
    {
        $this->findVisible($id);

        return $this->withAuthors(Comment::query()->where('activityId', $id)->where('kind', 'AUTOMATIC')->orderByDesc('createdAt')->limit(300)->get());
    }

    // ---------------------------------------------------------------- workflows

    /**
     * Cria as atividades do workflow de uma vez só (ou nenhuma). Enquanto as da aplicação anterior estiverem em aberto, o
     * mesmo workflow não se aplica de novo à mesma atividade: é clique repetido ou nova tentativa depois de queda da rede.
     */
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
        // Quem saiu do escritório ou não vê a atividade não recebe aviso, lembrete nem resumo: a etapa vai para o
        // responsável da atividade de origem, a equipe dela ou, por fim, quem aplicou.
        $team = ActivityUtils::responsibleUserIds(null, $a->responsibleTeamId);
        $able = array_filter($this->whoSees([$a->responsibleId, ...$wf->steps->pluck('responsibleUserId')->all(), ...$team], $a->matterId ?? $a->restrictedMatterId, $a->consultationId));
        $teamAble = array_intersect($team, array_keys($able)) !== [];
        [$created, $reassigned] = Db::tx(function () use ($a, $wf, $m, $dates, $able, $teamAble) {
            Db::app()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [Ctx::tenantId().":workflow:{$a->id}:{$wf->id}"]);
            // Os ids nascem da atividade, do workflow e da vez: é por eles que a repetição é reconhecida.
            for ($round = 1; ; $round++) {
                $ids = $wf->steps->map(static fn ($s, $i) => Uuid::uuid5(Uuid::NAMESPACE_OID, "{$a->id}:{$wf->id}:$round:$i")->toString())->all();
                $previous = Activity::query()->whereIn('id', $ids)->get(['id', 'status', 'deletedAt']);
                if ($previous->contains(static fn (Activity $p) => $p->status === 'OPEN' && $p->deletedAt === null)) {
                    throw Errors::conflict('WORKFLOW_ALREADY_APPLIED', 'Este workflow já foi aplicado a esta atividade, e há atividades dele em aberto. Conclua, cancele ou exclua essas atividades antes de aplicar de novo.');
                }
                if ($previous->isEmpty()) {
                    break;
                }
            }
            $defaultLists = TaskList::query()->where('isDefault', true)->pluck('id', 'ownerId')->all();
            $created = [];
            $reassigned = 0;
            foreach ($wf->steps as $i => $s) {
                $wanted = $s->responsibleMode === 'SPECIFIC_USER' && Js::truthy($s->responsibleUserId) ? $s->responsibleUserId : $a->responsibleId;
                $responsibleId = $s->responsibleMode === 'CREATOR'
                    ? $m->userId
                    : array_find([$wanted, $a->responsibleId], static fn (?string $userId) => $userId !== null && isset($able[$userId]));
                // Sem usuário definido pelo passo, a atividade criada fica com a equipe responsável da atividade de origem.
                $responsibleTeamId = $responsibleId === null && $teamAble ? $a->responsibleTeamId : null;
                if ($responsibleId === null && $responsibleTeamId === null) {
                    $responsibleId = $m->userId;
                }
                $moved = $s->responsibleMode !== 'CREATOR' && ($wanted ?? $a->responsibleTeamId) !== null && $responsibleId !== $wanted;
                $reassigned += (int) $moved;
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
                    ['id' => $ids[$i], 'type' => $type, 'title' => $s->title],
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
                        'taskListId' => ($responsibleId ? ($defaultLists[$responsibleId] ?? null) : null) ?? $a->taskListId ?? ($defaultLists[$m->userId] ??= self::defaultTaskList($m->userId)),
                        'matterId' => $a->matterId,
                        'restrictedMatterId' => $a->restrictedMatterId,
                        'consultationId' => $a->consultationId,
                    ],
                ));
                $created[] = $child;
                $this->history($child->id, $this->actorName().' criou '.self::ARTICLE[$type]." pelo workflow \"{$wf->title}\".".($moved ? ' O responsável previsto não está ativo ou não vê a atividade; confira quem ficou com ela.' : ''));
            }
            $count = count($created);
            $this->history($a->id, $this->actorName()." aplicou o workflow \"{$wf->title}\" (".($count === 1 ? '1 atividade' : "$count atividades").').');

            return [$created, $reassigned];
        });
        foreach ($created as $child) {
            $this->notifyResponsible($child, 'Uma atividade foi delegada a você');
        }

        return ['created' => count($created), 'ids' => array_map(static fn (Activity $child) => $child->id, $created), 'dates' => $dates, 'reassigned' => $reassigned];
    }

    /** Lista padrão da pessoa, criada quando falta: tarefa sem lista recusa qualquer alteração rápida. */
    private static function defaultTaskList(string $userId): string
    {
        return TaskList::query()->create(['ownerId' => $userId, 'name' => 'Lista de tarefas', 'isDefault' => true, 'sortOrder' => 0])->id;
    }

    // ---------------------------------------------------------------- relatórios

    /** Fuso em que a pessoa vê os horários na Agenda: planilha e PDF saem no mesmo. */
    public static function reportZone(): string
    {
        return AlertMail::zone(UserPreference::admin()->where('userId', Ctx::userId())->value('timezone'));
    }

    /** Nome do fuso, quando o relógio dele não é o de Brasília. */
    public static function reportZoneLabel(string $zone): ?string
    {
        $label = AlertMail::zoneLabel(Carbon::now(), $zone);

        return $label === 'horário de Brasília' ? null : $label;
    }

    /**
     * Atividades do relatório, na ordem pedida e em lotes, sem limite de quantidade.
     *
     * @param  array<string, mixed>  $q
     * @return \Generator<int, array<string, mixed>>
     */
    public function reportItems(array $q, int $batch = 1000): \Generator
    {
        $sort = $q['sort'] ?? null;
        $where = $this->buildWhere($q, Ctx::member());
        $today = ActivityUtils::spToday();
        for ($offset = 0; ; $offset += $batch) {
            $rows = $this->applyOrder(self::listQuery()->where($where), $sort, Js::truthy($sort) ? 'list' : 'calendar', false)->offset($offset)->limit($batch)->get();
            $people = $this->userNames([...$rows->pluck('responsibleId'), ...$rows->pluck('completedById')]);
            foreach ($rows as $row) {
                yield $this->out($row, $today) + [
                    'responsibleName' => $row->responsibleTeam ? 'Equipe '.$row->responsibleTeam->name : ($people[$row->responsibleId ?? ''] ?? ''),
                    'completedByName' => $people[$row->completedById ?? ''] ?? '',
                ];
            }
            if ($rows->count() < $batch) {
                return;
            }
        }
    }

    /** @param array<string, mixed> $q */
    public function reportCount(array $q): int
    {
        return Activity::query()->where($this->buildWhere($q, Ctx::member()))->count();
    }

    /** Linhas da planilha de atividades (rowsForReport do controller original). @param array<string, mixed> $q @return \Generator<int, array<string, string>> */
    public function rowsForReport(array $q, string $zone = ActivityPrint::ZONE): \Generator
    {
        foreach ($this->reportItems($q) as $a) {
            [$start, $end] = ActivityPrint::span($a, $zone);
            yield [
                'type' => Enums::ACTIVITY_TYPE_LABEL[$a['type']],
                'title' => $a['title'],
                'start' => $start,
                'end' => $end,
                'responsible' => $a['responsibleName'],
                'matter' => $a['matter']['title'] ?? $a['consultation']['subject'] ?? '',
                'status' => $a['overdue'] ? 'Atrasada' : Enums::ACTIVITY_STATUS_LABEL[$a['status']],
                'closedAt' => $a['completedAt'] ? ActivityPrint::instant($a['completedAt'], $zone) : '',
                'closedBy' => $a['completedByName'],
                'result' => $a['completionResult'] ?? '',
            ];
        }
    }

    /** @param array<string, mixed> $q */
    public function exportXlsx(array $q): string
    {
        $zone = self::reportZone();
        $label = self::reportZoneLabel($zone);
        $in = $label === null ? '' : " ($label)";

        return Reports::buildXlsx('Atividades', [
            ['header' => 'Tipo', 'key' => 'type', 'width' => 12],
            ['header' => 'Título', 'key' => 'title', 'width' => 48],
            ['header' => "Início$in", 'key' => 'start', 'width' => $in === '' ? 18 : 30],
            ['header' => "Fim$in", 'key' => 'end', 'width' => $in === '' ? 18 : 30],
            ['header' => 'Responsável', 'key' => 'responsible', 'width' => 26],
            ['header' => 'Processo', 'key' => 'matter', 'width' => 40],
            ['header' => 'Status', 'key' => 'status', 'width' => 14],
            ['header' => "Encerrada em$in", 'key' => 'closedAt', 'width' => $in === '' ? 18 : 36],
            ['header' => 'Encerrada por', 'key' => 'closedBy', 'width' => 26],
            ['header' => 'Resultado ou motivo', 'key' => 'result', 'width' => 48],
        ], $this->rowsForReport($q, $zone));
    }
}
