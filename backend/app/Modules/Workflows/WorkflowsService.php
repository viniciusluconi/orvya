<?php

namespace App\Modules\Workflows;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\Membership;
use App\Models\Workflow;
use App\Models\WorkflowStep;
use App\Modules\Activities\HolidaysService;
use Illuminate\Database\Eloquent\Builder;

/** Workflows: modelos de atividades (lógica de workflows.controller.ts). */
class WorkflowsService
{
    public function __construct(private HolidaysService $holidays, private AuditService $audit) {}

    private static function outStep(WorkflowStep $s): array
    {
        return [
            'id' => $s->id, 'position' => $s->position, 'type' => $s->type, 'title' => $s->title, 'sign' => $s->offsetSign, 'days' => $s->offsetDays,
            'businessDays' => $s->businessDays, 'baseDate' => $s->baseDate, 'priority' => $s->priority, 'responsibleMode' => $s->responsibleMode, 'responsibleUserId' => $s->responsibleUserId,
        ];
    }

    private static function withSteps(): Builder
    {
        return Workflow::query()->with(['steps' => static fn ($q) => $q->orderBy('position')]);
    }

    public function list(): array
    {
        return self::withSteps()->orderBy('title')->get()->map(static fn (Workflow $w) => [
            'id' => $w->id, 'title' => $w->title, 'description' => $w->description, 'createdAt' => $w->toArray()['createdAt'],
            'stepCount' => $w->steps->count(), 'steps' => $w->steps->map(self::outStep(...))->all(),
        ])->all();
    }

    private function find(string $id): Workflow
    {
        $w = self::withSteps()->where('id', $id)->first();
        if (! $w) {
            throw Errors::notFound('Workflow não encontrado.');
        }

        return $w;
    }

    public function get(string $id): array
    {
        $w = $this->find($id);

        return array_merge($w->toArray(), ['steps' => $w->steps->map(self::outStep(...))->all(), 'version' => self::version($w)]);
    }

    /** Identifica o conteúdo lido: salvar substitui todas as etapas, e só vale sobre o que a pessoa viu. */
    private static function version(Workflow $w): string
    {
        return md5((string) json_encode([$w->title, $w->description, $w->steps->map(static fn (WorkflowStep $s) => array_diff_key(self::outStep($s), ['id' => true]))->all()]));
    }

    /** Responsável fixo do passo precisa ser integrante ativo do escritório. @param array{steps: list<array<string, mixed>>} $b */
    private function assertResponsibles(array $b): void
    {
        $ids = [];
        foreach ($b['steps'] as $s) {
            if ($s['responsibleMode'] === 'SPECIFIC_USER' && Js::truthy($s['responsibleUserId'] ?? null)) {
                $ids[$s['responsibleUserId']] = true;
            }
        }
        $ids = array_keys($ids);
        if ($ids === []) {
            return;
        }
        $ok = Membership::admin()->where('tenantId', Ctx::tenantId())->whereIn('userId', $ids)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->count();
        if ($ok !== count($ids)) {
            throw Errors::field('steps', 'Responsável não encontrado no escritório.');
        }
    }

    /** @param array{steps: list<array<string, mixed>>} $b */
    private function saveSteps(string $workflowId, array $b): void
    {
        foreach ($b['steps'] as $i => $s) {
            WorkflowStep::query()->create([
                'workflowId' => $workflowId, 'position' => $i + 1, 'type' => $s['type'], 'title' => $s['title'], 'offsetSign' => $s['sign'], 'offsetDays' => $s['days'],
                'businessDays' => $s['businessDays'], 'baseDate' => $s['baseDate'], 'priority' => $s['priority'], 'responsibleMode' => $s['responsibleMode'],
                'responsibleUserId' => $s['responsibleMode'] === 'SPECIFIC_USER' ? $s['responsibleUserId'] : null,
            ]);
        }
    }

    /** @param array<string, mixed> $b */
    public function create(array $b): array
    {
        $this->assertResponsibles($b);
        $w = Db::tx(function () use ($b) {
            $w = Workflow::query()->create(['title' => $b['title'], 'description' => $b['description']]);
            $this->saveSteps($w->id, $b);

            return $w;
        });
        $this->audit->log(['action' => 'workflow.create', 'entity' => 'Workflow', 'entityId' => $w->id, 'after' => ['title' => $w->title, 'steps' => count($b['steps'])]]);

        return $this->get($w->id);
    }

    /**
     * `$ifMatch`: a versão que a pessoa abriu (`version`); sem ela (aplicativo antigo), salva sem conferir.
     *
     * @param  array<string, mixed>  $b
     */
    public function update(string $id, array $b, ?string $ifMatch = null): array
    {
        $w = $this->find($id);
        $previous = $w->title;
        $this->assertResponsibles($b);
        $expected = trim((string) preg_replace('~^W/~', '', (string) $ifMatch), '"');
        Db::tx(function () use ($w, $b, $expected) {
            Workflow::query()->where('id', $w->id)->lockForUpdate()->first();
            if ($expected !== '' && $expected !== self::version($this->find($w->id))) {
                throw Errors::conflict('VERSION_CONFLICT', 'Este workflow foi alterado por outra pessoa. Recarregue a página para ver a versão atual e refaça a sua alteração.');
            }
            Workflow::query()->where('id', $w->id)->update(['title' => $b['title'], 'description' => $b['description']]);
            WorkflowStep::query()->where('workflowId', $w->id)->delete();
            $this->saveSteps($w->id, $b);
        });
        $this->audit->log(['action' => 'workflow.update', 'entity' => 'Workflow', 'entityId' => $w->id, 'before' => ['title' => $previous], 'after' => ['title' => $b['title'], 'steps' => count($b['steps'])]]);

        return $this->get($w->id);
    }

    public function remove(string $id): void
    {
        $w = $this->find($id);
        Workflow::query()->where('id', $w->id)->delete();
        $this->audit->log(['action' => 'workflow.delete', 'entity' => 'Workflow', 'entityId' => $w->id, 'before' => ['title' => $w->title]]);
    }

    /** Datas calculadas para uma data base (dias úteis consideram feriados nacionais + do escritório). @param array{baseDate?: ?string} $b */
    public function preview(string $id, array $b): array
    {
        $w = $this->find($id);
        $baseDate = $b['baseDate'] ?? null;
        $dates = $this->holidays->computeDates($w->steps, $baseDate);

        return ['baseDate' => $baseDate, 'steps' => array_map(static fn (WorkflowStep $s, string $date) => self::outStep($s) + ['date' => $date], $w->steps->all(), $dates)];
    }

    /** Pré-visualização sem salvar (editor). @param array<string, mixed> $b */
    public function previewDraft(array $b): array
    {
        $baseDate = $b['baseDate'] ?? null;
        $dates = $this->holidays->computeDates(
            array_map(static fn (array $s) => ['offsetSign' => $s['sign'] >= 0 ? 1 : -1, 'offsetDays' => $s['days'], 'businessDays' => $s['businessDays'], 'baseDate' => $s['baseDate']], $b['steps']),
            $baseDate,
        );

        return ['baseDate' => $baseDate, 'dates' => $dates];
    }
}
