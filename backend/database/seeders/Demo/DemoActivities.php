<?php

namespace Database\Seeders\Demo;

use App\Models\Activity;
use App\Models\ActivityParticipant;
use App\Models\Comment;
use App\Models\KanbanBoard;
use App\Models\KanbanColumn;
use App\Models\TaskList;
use App\Models\Workflow;
use App\Models\WorkflowStep;
use App\Modules\Activities\TaskTitle;
use Illuminate\Support\Carbon;

/** seed/demo/activities.ts: 60 atividades por unidade de escala no mês corrente, 2 workflows e um quadro kanban personalizado. */
final class DemoActivities
{
    private const TASKS = [
        'Revisar minuta do contrato', 'Ligar para o cliente sobre documentos', 'Organizar pasta de provas', 'Atualizar planilha de custas',
        'Enviar procuração para assinatura', 'Conferir publicação do diário', 'Preparar relatório mensal ao cliente', 'Solicitar certidões',
        'Revisar cálculo de liquidação', 'Responder e-mail do perito',
    ];

    private const EVENTS = ['Reunião com cliente', 'Alinhamento semanal da equipe', 'Visita ao cartório', 'Call com correspondente', 'Treinamento interno'];

    private const DEADLINES = ['Contestação', 'Réplica', 'Recurso de apelação', 'Embargos de declaração', 'Manifestação sobre laudo', 'Contrarrazões'];

    private const HEARINGS = ['Audiência de conciliação', 'Audiência de instrução e julgamento', 'Audiência una', 'Sessão de mediação'];

    private const PLACES = ['Fórum Central — Sala 12', 'Fórum Regional de Pinheiros', 'Videoconferência (Teams)', 'Escritório — sala de reuniões'];

    private static function pad(int $n): string
    {
        return str_pad((string) $n, 2, '0', STR_PAD_LEFT);
    }

    /** @param list<array<string, mixed>> $steps */
    private static function workflow(DemoContext $c, string $title, string $description, array $steps): void
    {
        $w = Workflow::query()->create(['tenantId' => $c->tenantId, 'title' => $title, 'description' => $description]);
        foreach ($steps as $step) {
            WorkflowStep::query()->create(['tenantId' => $c->tenantId, 'workflowId' => $w->id, 'type' => 'TASK', 'businessDays' => true, 'baseDate' => 'ACTIVITY_DATE'] + $step);
        }
    }

    /** @return array{id: string, columns: list<KanbanColumn>}|null */
    private static function board(?KanbanBoard $board): ?array
    {
        return $board ? ['id' => $board->id, 'columns' => KanbanColumn::query()->where('boardId', $board->id)->orderBy('position')->get()->all()] : null;
    }

    public static function seed(DemoContext $c): void
    {
        $nowMs = (int) floor(microtime(true) * 1000) - 3 * 3600000;
        $now = Carbon::createFromTimestampMsUTC($nowMs);
        $year = (int) $now->format('Y');
        $month = (int) $now->format('n') - 1;
        $daysInMonth = (int) gmdate('t', gmmktime(0, 0, 0, $month + 1, 1, $year));
        $todayIso = $now->format('Y-m-d');
        $people = array_values(array_unique([$c->ownerId, ...array_column($c->users, 'id')]));
        $legalPeople = array_values(array_unique([$c->ownerId, ...array_column($c->lawyers(), 'id')]));

        // Listas padrão (uma por usuário) + uma lista extra do titular.
        $lists = [];
        foreach ($people as $userId) {
            $l = TaskList::query()->where('ownerId', $userId)->where('isDefault', true)->first()
                ?? TaskList::query()->create(['tenantId' => $c->tenantId, 'ownerId' => $userId, 'name' => 'Lista de tarefas', 'isDefault' => true]);
            $lists[$userId] = $l->id;
        }
        TaskList::query()->create(['tenantId' => $c->tenantId, 'ownerId' => $c->ownerId, 'name' => 'Pendências administrativas', 'isDefault' => false, 'sortOrder' => 1]);

        // Quadro kanban personalizado.
        $custom = KanbanBoard::query()->create(['tenantId' => $c->tenantId, 'name' => $c->index === 0 ? 'Contencioso cível' : 'Trabalhista', 'isDefault' => false]);
        foreach ([['Triagem', 1, null], ['Em elaboração', 2, null], ['Revisão', 3, null], ['Protocolado', 4, 'DONE']] as [$name, $position, $maps]) {
            KanbanColumn::query()->create(['tenantId' => $c->tenantId, 'boardId' => $custom->id, 'name' => $name, 'position' => $position, 'mapsToStatus' => $maps]);
        }
        $board = self::board($custom);
        $defBoard = self::board(KanbanBoard::query()->where('isDefault', true)->first());

        // Workflows.
        self::workflow($c, 'Contestação — rito comum', 'Passos padrão para preparar e protocolar a contestação.', [
            ['position' => 1, 'title' => 'Solicitar documentos ao cliente', 'offsetSign' => -1, 'offsetDays' => 10, 'priority' => 2, 'responsibleMode' => 'ACTIVITY_RESPONSIBLE'],
            ['position' => 2, 'title' => 'Elaborar minuta da contestação', 'offsetSign' => -1, 'offsetDays' => 5, 'priority' => 3, 'responsibleMode' => 'ACTIVITY_RESPONSIBLE'],
            ['position' => 3, 'title' => 'Revisar peça', 'offsetSign' => -1, 'offsetDays' => 2, 'priority' => 3, 'responsibleMode' => 'CREATOR'],
            ['position' => 4, 'title' => 'Protocolar e juntar comprovante', 'offsetSign' => 1, 'offsetDays' => 0, 'priority' => 3, 'responsibleMode' => 'ACTIVITY_RESPONSIBLE'],
        ]);
        self::workflow($c, 'Preparação de audiência', 'Checklist de preparação para audiências de instrução.', [
            ['position' => 1, 'title' => 'Confirmar testemunhas', 'offsetSign' => -1, 'offsetDays' => 7, 'priority' => 2, 'responsibleMode' => 'ACTIVITY_RESPONSIBLE'],
            ['position' => 2, 'title' => 'Enviar orientações ao cliente', 'offsetSign' => -1, 'offsetDays' => 3, 'priority' => 2, 'responsibleMode' => 'ACTIVITY_RESPONSIBLE'],
            ['position' => 3, 'title' => 'Registrar ata no sistema', 'offsetSign' => 1, 'offsetDays' => 1, 'priority' => 0, 'responsibleMode' => 'CREATOR'],
        ]);

        // 60 atividades distribuídas no mês.
        $total = 60 * $c->scale;
        $types = [];
        for ($i = 0; $i < $total; $i++) {
            $types[] = $i % 10 < 4 ? 'TASK' : ($i % 10 < 6 ? 'EVENT' : ($i % 10 < 8 ? 'DEADLINE' : 'HEARING'));
        }
        $pos = 0;
        for ($i = 0; $i < $total; $i++) {
            $type = $types[$i];
            $day = 1 + intdiv($i * $daysInMonth, $total);
            $dateIso = $c->scale > 1 && $i % 3 === 0
                ? gmdate('Y-m-d', gmmktime(0, 0, 0, $month - 5 + ($i % 8) + 1, $day, $year))
                : "$year-".self::pad($month + 1).'-'.self::pad($day);
            $past = $dateIso < $todayIso;
            $legal = $type === 'DEADLINE' || $type === 'HEARING';
            $responsibleId = $legal ? $c->pick($legalPeople) : $c->pick($people);
            $createdById = $legal ? $c->pick($legalPeople) : $c->pick($people);
            $matterId = $c->matterIds && ($type === 'HEARING' || $c->rand() < 0.6) ? $c->pick($c->matterIds) : null;
            if ($type === 'HEARING' && ! $matterId) {
                continue;
            }
            $status = $past ? ($c->rand() < 0.7 ? 'DONE' : ($c->rand() < 0.15 ? 'CANCELED' : 'OPEN')) : ($c->rand() < 0.1 ? 'DONE' : 'OPEN');
            $hour = 9 + (int) floor($c->rand() * 8);
            $startAt = $type === 'EVENT' || $type === 'HEARING' ? Carbon::parse("{$dateIso}T".self::pad($hour + 3).':'.($c->rand() < 0.5 ? '00' : '30').':00.000Z')->utc() : null;
            $onBoard = $i % 4 === 0 ? $board : ($i % 7 === 0 ? $defBoard : null);
            $col = null;
            if ($onBoard) {
                $cols = $onBoard['columns'];
                $col = $status === 'DONE' ? ($cols[count($cols) - 1] ?? null) : ($cols[(int) floor($c->rand() * (count($cols) - 1))] ?? null);
            }
            $participants = $c->rand() < 0.3 ? array_values(array_filter([$c->pick($people)], static fn ($p) => $p !== $responsibleId)) : [];
            $title = match ($type) {
                'TASK' => $c->pick(self::TASKS),
                'EVENT' => $c->pick(self::EVENTS),
                'DEADLINE' => $c->pick(self::DEADLINES),
                default => $c->pick(self::HEARINGS),
            };
            $d = ['tenantId' => $c->tenantId, 'type' => $type, 'title' => $title];
            if ($type === 'TASK') {
                $d = TaskTitle::registerTaskTitle($c->tenantId, $title) + $d;
            }
            $d['description'] = $c->rand() < 0.3 ? 'Verificar documentos anexados e alinhar com o responsável.' : null;
            $d['status'] = $status;
            $d['priority'] = (int) floor($c->rand() * 3);
            $d['startAt'] = $startAt;
            $d['endAt'] = $startAt ? $startAt->copy()->addMinutes($type === 'HEARING' ? 90 : 60) : null;
            $d['allDay'] = false;
            $d['dueDate'] = Carbon::parse("{$dateIso}T00:00:00.000Z")->utc();
            $d['location'] = $startAt ? $c->pick(self::PLACES) : null;
            $d['modality'] = $type === 'HEARING' ? $c->pick(['PRESENCIAL', 'VIRTUAL', 'HIBRIDO']) : ($type === 'EVENT' ? $c->pick(['PRESENCIAL', 'VIRTUAL', 'NAO_SE_APLICA']) : null);
            $d['courthouse'] = $type === 'HEARING' ? 'Fórum Central' : null;
            $d['courtRoom'] = $type === 'HEARING' ? 'Sala '.(1 + (int) floor($c->rand() * 20)) : null;
            $d['alertAmount'] = $type === 'DEADLINE' ? 2 : ($type === 'HEARING' ? 1 : null);
            $d['alertUnit'] = $legal ? 'DAYS' : null;
            $d['alertSentAt'] = $past ? Carbon::now() : null;
            $d['responsibleId'] = $responsibleId;
            $d['createdById'] = $createdById;
            $d['taskListId'] = $type === 'TASK' ? ($lists[$responsibleId] ?? null) : null;
            $d['matterId'] = $matterId;
            $d['kanbanBoardId'] = $col ? $onBoard['id'] : null;
            $d['kanbanColumnId'] = $col?->id;
            $d['kanbanPosition'] = $pos++;
            $d['completedAt'] = $status === 'DONE' ? Carbon::parse("{$dateIso}T20:00:00.000Z")->utc() : null;
            $d['completedById'] = $status === 'DONE' ? $responsibleId : null;
            $a = Activity::query()->create($d);
            foreach ($participants as $userId) {
                ActivityParticipant::query()->create(['tenantId' => $c->tenantId, 'activityId' => $a->id, 'userId' => $userId]);
            }
            Comment::query()->create(['tenantId' => $c->tenantId, 'activityId' => $a->id, 'authorId' => $createdById, 'kind' => 'AUTOMATIC', 'text' => 'Atividade criada.', 'mentions' => []]);
            $c->activityIds[] = $a->id;
            if ($i % 9 === 0) {
                Comment::query()->create(['tenantId' => $c->tenantId, 'activityId' => $a->id, 'authorId' => $c->pick($people), 'kind' => 'MANUAL', 'text' => 'Já separei os documentos, podemos seguir.', 'mentions' => []]);
            }
        }
    }
}
