<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Enums;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Document;
use App\Models\Expense;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Models\Matter;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;

/**
 * Exclusão do processo: barra o que tem financeiro lançado, solta os vínculos e avisa quem o acompanhava. O processo vai
 * para a lixeira por 30 dias com partes, andamentos, instâncias e demandas; os vínculos soltos ficam na auditoria, para
 * "Restaurar" reatá-los (TrashService). A rotina da lixeira apaga de vez o que passou de 30 dias.
 */
class MatterRemoval
{
    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private MatterAccess $access,
        private MatterAlerts $alerts,
    ) {}

    /** Processo com lançamento, honorário ou despesa já faturada não sai. */
    public static function requireNoFinancial(string $id): void
    {
        $entries = FinancialEntry::query()->where('matterId', $id)->whereNull('deletedAt')->count();
        $billedHonoraries = Honorary::query()->where('matterId', $id)->whereNull('deletedAt')->where(static fn ($q) => $q->whereNotNull('billId')->orWhereNotIn('status', ['TO_BILL']))->count();
        $billedExpenses = Expense::query()->where('matterId', $id)->whereNull('deletedAt')->whereNotNull('billId')->count();
        if ($entries + $billedHonoraries + $billedExpenses > 0) {
            throw MattersUtil::MATTER_HAS_FINANCIAL_ENTRIES();
        }
    }

    public function remove(string $id): void
    {
        $m = $this->access->getVisible($id);
        if (! Permissions::canDeleteRecord(Ctx::member(), $m)) {
            throw Errors::forbidden();
        }
        self::requireNoFinancial($id);

        $now = Carbon::now();
        $notifyIds = [];
        // O que sai de processo restrito continua restrito a quem via o processo, que fica na tabela por soft delete; o que
        // sai de processo em segredo de justiça, mesmo público no escritório, continua fora do Assistente.
        $restricted = $m->visibility === 'PUBLIC' && ! $m->judicialSecrecy ? [] : ['restrictedMatterId' => $id];
        $unlinked = [];
        $deletedActivities = Db::tx(function () use ($id, $now, $restricted, &$notifyIds, &$unlinked) {
            $this->limits->deactivateMonitoring($id);
            $activities = Activity::query()->where('matterId', $id)->whereNull('deletedAt')->with(['participants:activityId,userId', 'responsibleTeam:id', 'responsibleTeam.members:teamId,userId'])->get();
            foreach ($activities as $activity) {
                if (Js::truthy($activity->responsibleId)) {
                    $notifyIds[$activity->responsibleId] = true;
                }
                foreach ($activity->responsibleTeam?->members ?? [] as $member) {
                    $notifyIds[$member->userId] = true;
                }
                foreach ($activity->participants as $participant) {
                    $notifyIds[$participant->userId] = true;
                }
            }
            $legal = $activities->filter(static fn ($a) => $a->type === 'DEADLINE' || $a->type === 'HEARING')->pluck('id')->values()->all();
            if ($legal !== []) {
                Activity::query()->whereIn('id', $legal)->update(['deletedAt' => $now]);
            }
            // Tarefas, eventos, atendimentos, documentos e processos filhos se soltam (continuam visíveis a quem via o
            // processo); a lista fica na auditoria para a restauração reatá-los. Partes, andamentos, instâncias e
            // demandas ficam com o processo na lixeira.
            $unlinked = [
                'activities' => Activity::query()->where('matterId', $id)->whereIn('type', ['TASK', 'EVENT'])->pluck('id')->all(),
                'consultations' => Consultation::query()->where('matterId', $id)->pluck('id')->all(),
                'documents' => Document::query()->where('matterId', $id)->pluck('id')->all(),
                'children' => Matter::query()->where('parentMatterId', $id)->pluck('id')->all(),
            ];
            Activity::query()->where('matterId', $id)->whereIn('type', ['TASK', 'EVENT'])->update(['matterId' => null] + $restricted);
            Consultation::query()->where('matterId', $id)->update(['matterId' => null] + $restricted);
            Document::query()->where('matterId', $id)->update(['matterId' => null] + $restricted);
            Matter::query()->where('parentMatterId', $id)->update(['parentMatterId' => null]);
            $this->audit->logMany(array_map(static fn (string $child) => ['action' => 'matter.detach', 'entity' => 'Matter', 'entityId' => $child, 'before' => ['parentMatterId' => $id], 'after' => ['parentMatterId' => null]], $unlinked['children']), 'pgsql');
            Honorary::query()->where('matterId', $id)->whereNull('deletedAt')->update(['deletedAt' => $now]);
            Expense::query()->where('matterId', $id)->whereNull('deletedAt')->update(['deletedAt' => $now]);
            MatterRows::updateMatter($id, ['deletedAt' => $now, 'parentMatterId' => null, 'isMonitored' => false, 'version' => MatterRows::bumpVersion()]);

            return count($legal);
        });

        foreach (ActivityUtils::responsibleUserIds($m->responsibleId, $m->responsibleTeamId) as $userId) {
            $notifyIds[$userId] = true;
        }
        unset($notifyIds[Ctx::userId()]);
        $actor = Ctx::get()->userName ?? ($this->access->userNames([Ctx::userId()])[Ctx::userId()] ?? 'Um usuário');
        $this->alerts->createAlerts(array_map('strval', array_keys($notifyIds)), [
            'category' => 'LAWSUIT',
            'title' => 'Processo '.mb_strtolower(Enums::MATTER_TYPE_LABEL[$m->type], 'UTF-8')." excluído: {$m->title}",
            'body' => "$actor excluiu o processo. Prazos e audiências vinculados foram para a lixeira com ele, por 30 dias.",
            'link' => null,
        ], $m);
        $this->audit->log(['action' => 'matter.delete', 'entity' => 'Matter', 'entityId' => $id, 'before' => ['title' => $m->title, 'type' => $m->type, 'status' => $m->status, 'parentMatterId' => $m->parentMatterId, 'wasMonitored' => (bool) $m->isMonitored], 'after' => ['deletedActivities' => $deletedActivities, 'unlinked' => $unlinked]]);
    }
}
