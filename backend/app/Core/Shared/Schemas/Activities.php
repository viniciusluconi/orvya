<?php

namespace App\Core\Shared\Schemas;

use App\Core\Shared\Enums;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Atividades, listas de tarefas, comentários, checklists, feriados e alertas (packages/shared/src/schemas/activities.ts). */
class Activities
{
    public const ALERT_UNITS = ['HOURS', 'DAYS'];

    public const HOLIDAY_SCOPES = ['FORENSE', 'MUNICIPAL', 'ESTADUAL'];

    public const HOLIDAY_SCOPE_LABEL = ['NACIONAL' => 'Nacional', 'FORENSE' => 'Forense', 'MUNICIPAL' => 'Municipal', 'ESTADUAL' => 'Estadual'];

    public const ACTIVITY_TITLE_TYPES = ['TASK', 'EVENT', 'DEADLINE', 'HEARING'];

    /** Aceita `a,b` ou `?x=a&x=b` (query) e devolve lista; ausente continua ausente. */
    public static function csvList(): Schema
    {
        return Z::union([Z::string(), Z::array(Z::string())])->optional()->transform(static function ($v) {
            if ($v === null) {
                return Z::undefined();
            }
            $out = [];
            foreach (is_array($v) ? $v : [$v] as $item) {
                foreach (explode(',', $item) as $part) {
                    $part = Js::trim($part);
                    if ($part !== '') {
                        $out[] = $part;
                    }
                }
            }

            return $out;
        });
    }

    private static function emptyToNull(mixed $v): mixed
    {
        return Js::truthy($v) ? $v : null;
    }

    private static function nullableStr(int $max): Schema
    {
        return Z::string()->trim()->max($max, "Máximo de $max caracteres")->optional()->nullable()->transform(self::emptyToNull(...));
    }

    /** URL http(s) opcional (ex.: link da sala virtual); vazio vira `null`. */
    private static function nullableUrl(): Schema
    {
        return Z::string()->trim()->max(500, 'Máximo de 500 caracteres')
            ->refine(static fn ($v) => ! Js::truthy($v) || preg_match('~^https?://\S+$~iD', $v), 'Informe um link válido, começando com http:// ou https://')
            ->optional()->nullable()->transform(self::emptyToNull(...));
    }

    public static function nullableId(): Schema
    {
        return Z::string()->optional()->nullable()->transform(self::emptyToNull(...));
    }

    private static function dateOrNull(): Schema
    {
        return Z::union([Common::isoDate(), Z::literal(''), Z::null()])->optional()->transform(self::emptyToNull(...));
    }

    private static function dateTimeOrNull(): Schema
    {
        return Z::union([Common::isoDateTime(), Z::literal(''), Z::null()])->optional()->transform(self::emptyToNull(...));
    }

    /** Campos editáveis de uma atividade (sem o tipo). Regras por tipo em `validateActivityByType`. */
    public static function activityFields(): Schema
    {
        return Z::object([
            'title' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(500, 'Máximo de 500 caracteres'),
            'titleItemId' => self::nullableId(),
            'description' => Z::string()->trim()->max(10000, 'Máximo de 10000 caracteres')->nullable()->optional(),
            'status' => Z::enum(Enums::ACTIVITY_STATUSES)->optional(),
            'priority' => Z::coerceNumber()->int()->min(0)->max(3)->default(0),
            'startAt' => self::dateTimeOrNull(),
            'endAt' => self::dateTimeOrNull(),
            'allDay' => Z::boolean()->default(false),
            'dueDate' => self::dateOrNull(),
            'location' => self::nullableStr(300),
            'modality' => Z::union([Z::enum(Enums::MODALITIES), Z::literal(''), Z::null()])->optional()->transform(self::emptyToNull(...)),
            'courthouse' => self::nullableStr(200),
            'courtRoom' => self::nullableStr(100),
            'meetingUrl' => self::nullableUrl(),
            'alertAmount' => Z::union([Z::coerceNumber()->int()->min(1, 'Mínimo 1')->max(365, 'Máximo 365'), Z::literal(''), Z::null()])
                ->optional()->transform(static fn ($v) => $v === '' || $v === null ? null : $v),
            'alertUnit' => Z::union([Z::enum(self::ALERT_UNITS), Z::literal(''), Z::null()])->optional()->transform(self::emptyToNull(...)),
            'externalEmails' => Z::array(Z::string()->trim()->toLowerCase()->email('E-mail inválido.'))->max(20)->default([]),
            // Responsável: um usuário (`responsibleId`) OU uma equipe (`responsibleTeamId`).
            'responsibleId' => self::nullableId(),
            'responsibleTeamId' => self::nullableId(),
            'participantIds' => Z::array(Z::string())->max(50)->default([]),
            'taskListId' => self::nullableId(),
            'matterId' => self::nullableId(),
            'consultationId' => self::nullableId(),
            'parentActivityId' => self::nullableId(),
            'kanbanBoardId' => self::nullableId(),
            'kanbanColumnId' => self::nullableId(),
            'recurrenceRule' => Z::union([Z::enum(Enums::RECURRENCE_RULES), Z::literal(''), Z::null()])->optional()->transform(self::emptyToNull(...)),
            'recurrenceUntil' => self::dateOrNull(),
            'sourcePublicationId' => self::nullableId(),
            'sourceMovementId' => self::nullableId(),
        ]);
    }

    /**
     * Regras por tipo. Retorna a lista de erros por campo.
     *
     * @param  array<string, mixed>  $a
     * @return list<array{path: string, message: string}>
     */
    public static function validateActivityByType(string $type, array $a): array
    {
        $has = static fn (string $key) => Js::truthy($a[$key] ?? null);
        $e = [];
        if (! $has('responsibleId') && ! $has('responsibleTeamId')) {
            $e[] = ['path' => 'responsibleId', 'message' => 'Obrigatório'];
        }
        if ($has('responsibleId') && $has('responsibleTeamId')) {
            $e[] = ['path' => 'responsibleId', 'message' => 'Escolha um usuário ou uma equipe, não os dois'];
        }
        if ($type === 'TASK' && ! $has('taskListId')) {
            $e[] = ['path' => 'taskListId', 'message' => 'Obrigatório'];
        }
        if ($type === 'DEADLINE' && ! $has('dueDate')) {
            $e[] = ['path' => 'dueDate', 'message' => 'Obrigatório'];
        }
        if ($type === 'HEARING') {
            if (! $has('startAt')) {
                $e[] = ['path' => 'startAt', 'message' => 'Obrigatório'];
            }
            if (! $has('matterId')) {
                $e[] = ['path' => 'matterId', 'message' => 'Obrigatório'];
            }
        }
        if ($type === 'EVENT') {
            if (! $has('startAt')) {
                $e[] = ['path' => 'startAt', 'message' => 'Obrigatório'];
            }
            if (! $has('endAt')) {
                $e[] = ['path' => 'endAt', 'message' => 'Obrigatório'];
            }
        }
        // `new Date(x) < new Date(y)` do original: com data inválida (`Invalid Date`) a comparação é falsa, sem erro extra.
        $start = $has('startAt') ? Js::date($a['startAt']) : null;
        $end = $has('endAt') ? Js::date($a['endAt']) : null;
        if ($start !== null && $end !== null && $end->lt($start)) {
            $e[] = ['path' => 'endAt', 'message' => 'O término deve ser após o início'];
        }
        if ($has('kanbanBoardId') && ! $has('kanbanColumnId')) {
            $e[] = ['path' => 'kanbanColumnId', 'message' => 'Obrigatório'];
        }
        if ($has('alertAmount') && ! $has('alertUnit')) {
            $e[] = ['path' => 'alertUnit', 'message' => 'Obrigatório'];
        }
        if ($has('recurrenceUntil') && ! $has('recurrenceRule')) {
            $e[] = ['path' => 'recurrenceRule', 'message' => 'Obrigatório'];
        }

        return $e;
    }

    public static function activityCreate(): Schema
    {
        return self::activityFields()
            ->extend(['type' => Z::enum(Enums::ACTIVITY_TYPES, 'Obrigatório')])
            ->superRefine(static function ($a, $ctx) {
                foreach (self::validateActivityByType($a['type'], $a) as $issue) {
                    $ctx->addIssue(['path' => [$issue['path']], 'message' => $issue['message']]);
                }
            });
    }

    /** PUT: todos os campos opcionais; o serviço mescla com o registro e revalida por tipo. */
    public static function activityUpdate(): Schema
    {
        return Common::partialObject(self::activityFields())->extend(['version' => Z::coerceNumber()->int()->optional()]);
    }

    /** Registro (tipo RECORD): mesmo formulário do andamento manual — texto, responsável, data e hora. */
    public static function activityRecord(): Schema
    {
        return Z::object([
            'contentHtml' => Z::string('Obrigatório')->min(1, 'Obrigatório')->max(100000, 'Texto muito longo'),
            'matterId' => Z::string('Obrigatório')->min(1, 'Obrigatório'),
            'responsibleId' => self::nullableId(),
            'date' => Common::isoDate(),
            'time' => Z::string()->optional()->nullable()
                ->refine(static fn ($v) => ! Js::truthy($v) || preg_match('/^([01]\d|2[0-3]):[0-5]\d$/D', $v), 'Hora inválida')
                ->transform(self::emptyToNull(...)),
        ]);
    }

    public static function activityScopeQuery(): Schema
    {
        return Z::object(['scope' => Z::enum(['this', 'following'])->default('this')]);
    }

    private static function booleanFlag(): Schema
    {
        return Z::preprocess(static fn ($v) => $v === true || $v === 'true' || $v === '1', Z::boolean())->optional();
    }

    public static function activityListQuery(): Schema
    {
        return Z::object([
            'types' => self::csvList()->pipe(Z::array(Z::enum(Enums::ALL_ACTIVITY_TYPES))->optional()),
            'status' => Z::enum([...Enums::ACTIVITY_STATUSES, 'ALL', 'OVERDUE'])->optional(),
            'from' => Z::union([Common::isoDate(), Common::isoDateTime()])->optional(),
            'to' => Z::union([Common::isoDate(), Common::isoDateTime()])->optional(),
            // Usuários responsáveis — inclui as atividades das equipes de que eles fazem parte.
            'responsibleIds' => self::csvList(),
            'responsibleTeamIds' => self::csvList(),
            'participantIds' => self::csvList(),
            'createdByIds' => self::csvList(),
            // Combinação das atribuições (OR) para os ids em `people`: R=responsável, P=envolvido, C=quem criou.
            'people' => self::csvList(),
            'roles' => self::csvList(),
            'matterId' => Z::string()->optional(),
            'consultationId' => Z::string()->optional(),
            'taskListId' => Z::string()->optional(),
            'parentActivityId' => Z::string()->optional(),
            'q' => Z::string()->optional(),
            'includeOverdue' => self::booleanFlag(),
            // Somente atividades "minhas" (responsável ou dono da lista) — área de trabalho.
            'mine' => self::booleanFlag(),
            'priority' => Z::coerceNumber()->int()->min(0)->max(3)->optional(),
            'view' => Z::enum(['list', 'calendar'])->default('list'),
            'sort' => Z::string()->optional(),
            'limit' => Z::coerceNumber()->int()->min(1)->max(200)->default(50),
            'cursor' => Z::string()->optional(),
        ]);
    }

    /** Na ação rápida, campo ausente não altera nada; `dateOrNull` converteria a ausência em `null` e apagaria a data. */
    private static function keepUndefined(Schema $schema): Schema
    {
        return Z::union([Z::undefinedType(), $schema]);
    }

    public static function activityQuick(): Schema
    {
        return Z::object([
            'responsibleId' => Z::string()->min(1)->optional(),
            'responsibleTeamId' => Z::string()->min(1)->optional(),
            'dueDate' => self::keepUndefined(self::dateOrNull()),
            'startAt' => self::keepUndefined(self::dateTimeOrNull()),
            'priority' => Z::coerceNumber()->int()->min(0)->max(3)->optional(),
        ])->refine(static fn ($v) => $v !== [], 'Informe ao menos um campo');
    }

    /** Conclusão: resultado opcional (campo de formulário multipart, com os documentos em `files`). */
    public static function activityComplete(): Schema
    {
        return Z::object(['result' => Z::string()->trim()->max(5000, 'Use até 5.000 caracteres.')->optional()]);
    }

    /** Cancelamento: como a conclusão, com o andamento que originou a ação pela sugestão de audiência. */
    public static function activityCancel(): Schema
    {
        return self::activityComplete()->extend(['sourceMovementId' => Z::string()->min(1)->optional()])->default([]);
    }

    public static function reschedule(): Schema
    {
        return Z::object(['preset' => Z::enum(['TOMORROW', 'NEXT_MONDAY', 'NONE', 'DATE']), 'date' => Common::isoDate()->optional()])
            ->superRefine(static function ($v, $ctx) {
                if ($v['preset'] === 'DATE' && ! Js::truthy($v['date'] ?? null)) {
                    $ctx->addIssue(['path' => ['date'], 'message' => 'Obrigatório']);
                }
            });
    }

    public static function checklistItem(): Schema
    {
        return Z::object([
            'id' => Z::string()->optional(),
            'text' => Z::string()->trim()->min(1, 'Obrigatório')->max(500),
            'done' => Z::boolean()->default(false),
        ]);
    }

    public static function checklist(): Schema
    {
        return Z::object([
            'title' => Z::string()->trim()->min(1, 'Obrigatório')->max(200, 'Máximo de 200 caracteres'),
            'items' => Z::array(self::checklistItem())->max(200)->default([]),
        ]);
    }

    public static function comment(): Schema
    {
        return Z::object([
            'text' => Z::string()->trim()->min(1, 'Obrigatório')->max(5000, 'Máximo de 5000 caracteres'),
            'mentions' => Z::array(Z::string())->max(50)->default([]),
        ]);
    }

    public static function applyWorkflow(): Schema
    {
        return Z::object(['workflowId' => Z::string()->min(1, 'Obrigatório')]);
    }

    // ---------------- Listas de tarefas ----------------

    public static function taskList(): Schema
    {
        return Z::object(['name' => Z::string()->trim()->min(1, 'Obrigatório')->max(60, 'Máximo de 60 caracteres')]);
    }

    public static function taskListReorder(): Schema
    {
        return Z::object(['ids' => Z::array(Z::string())->min(1)]);
    }

    // ---------------- Feriados ----------------

    public static function holiday(): Schema
    {
        return Z::object([
            'date' => Common::isoDate(),
            'name' => Z::string()->trim()->min(1, 'Obrigatório')->max(120),
            'scope' => Z::enum(self::HOLIDAY_SCOPES)->default('FORENSE'),
            'uf' => Z::string()->trim()->length(2)->optional()->nullable(),
            'city' => Z::string()->trim()->max(120)->optional()->nullable(),
        ]);
    }

    public static function holidayListQuery(): Schema
    {
        return Z::object(['year' => Z::coerceNumber()->int()->min(1990)->max(2100)->default((int) gmdate('Y'))]);
    }

    // ---------------- Alertas ----------------

    public static function alertListQuery(): Schema
    {
        return Z::object([
            'category' => Z::enum(Enums::ALERT_CATEGORIES)->optional(),
            'important' => self::booleanFlag(),
            'unread' => self::booleanFlag(),
            'read' => self::booleanFlag(),
            'limit' => Z::coerceNumber()->int()->min(1)->max(100)->default(30),
            'cursor' => Z::string()->optional(),
        ]);
    }

    public static function alertImportant(): Schema
    {
        return Z::object(['important' => Z::boolean()]);
    }

    // ---------------- Área de trabalho ----------------

    public static function myActivitiesQuery(): Schema
    {
        return Z::object([
            'period' => Z::enum(['TODAY', 'WEEK', 'MONTH', 'NEXT_WEEK'])->default('WEEK'),
            'responsibleIds' => self::csvList(),
            'scope' => Z::enum(['MINE', 'ALL'])->default('MINE'),
        ]);
    }

    // ---------------- Títulos tabelados de atividades ----------------

    public static function activityTitleType(): Schema
    {
        return Z::enum(self::ACTIVITY_TITLE_TYPES);
    }

    public static function activityTitleItem(): Schema
    {
        return Z::object([
            'name' => Z::string()->trim()->min(1, 'Obrigatório')->max(500, 'Máximo de 500 caracteres'),
            'defaultDescription' => Z::string()->trim()->max(10000, 'Máximo de 10000 caracteres')->nullable()->optional(),
        ]);
    }
}
