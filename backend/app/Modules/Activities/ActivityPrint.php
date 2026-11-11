<?php

namespace App\Modules\Activities;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Shared\Enums;
use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\Reports;
use App\Models\Matter;
use App\Models\StakeholderRole;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Support\Carbon;

/** Impressão de atividades em fichas de PDF (activity-print.ts). */
final class ActivityPrint
{
    /** @param array<string, mixed> $q */
    public static function activityPrintPdf(ActivitiesService $svc, array $q): string
    {
        ['items' => $items, 'truncated' => $truncated] = $svc->list(['view' => 'calendar'] + $q);
        if ($truncated) {
            throw Errors::rule('REPORT_LIMIT', 'O relatório permite até 3.000 atividades. Refine os filtros.');
        }
        $userIds = array_values(array_unique(array_filter(array_column($items, 'responsibleId'))));
        $matterIds = array_values(array_unique(array_filter(array_column($items, 'matterId'))));
        $names = $userIds ? User::admin()->whereIn('id', $userIds)->pluck('name', 'id')->all() : [];
        $matters = $matterIds
            ? Matter::query()->whereIn('id', $matterIds)->whereNull('deletedAt')->where(ActivityUtils::visibleMatterWhere(Ctx::member()))
                ->with(['parties' => static fn ($p) => $p->orderBy('id')->select(['id', 'matterId', 'roleId', 'contactId']), 'parties.contact:id,name'])
                ->get(['id', 'recordNumber', 'cnjNumber', 'courtDivision', 'courtBranch', 'courtForum'])
            : collect();
        $byMatter = [];
        $roleIds = [];
        foreach ($matters as $matter) {
            $row = $matter->toArray();
            $row['parties'] = $matter->parties->map(static fn ($party) => ['roleId' => $party->roleId, 'contact' => ['name' => $party->contact->name]])->all();
            $byMatter[$matter->id] = $row;
            array_push($roleIds, ...array_filter($matter->parties->pluck('roleId')->all()));
        }
        $roleNames = $roleIds ? StakeholderRole::query()->whereIn('id', array_values(array_unique($roleIds)))->pluck('name', 'id')->all() : [];
        $tenantName = Tenant::admin()->where('id', Ctx::tenantId())->value('name');
        $period = null;
        $from = $q['from'] ?? null;
        $to = $q['to'] ?? null;
        if (Js::truthy($from) || Js::truthy($to)) {
            $period = 'Período: '.(Js::truthy($from) ? Reports::fmtDate($from) : '…').' a '.(Js::truthy($to) ? Reports::fmtDate($to) : '…');
        }
        $blocks = $items !== []
            ? array_map(static fn (array $a) => self::activityPrintBlock(
                $a,
                $byMatter[$a['matterId'] ?? ''] ?? null,
                ! empty($a['responsibleTeam']) ? 'Equipe '.$a['responsibleTeam']['name'] : ($names[$a['responsibleId'] ?? ''] ?? ''),
                $roleNames,
            ), $items)
            : [['kind' => 'text', 'text' => 'Nenhuma atividade encontrada para os filtros selecionados.', 'muted' => true]];

        return Reports::buildPdf(array_filter(['title' => 'Atividades', 'subtitle' => $period, 'office' => $tenantName, 'blocks' => $blocks], static fn ($v) => $v !== null));
    }

    private static function when(array $a): string
    {
        if (! Js::truthy($a['startAt'] ?? null)) {
            return Reports::fmtDate($a['dueDate'] ?? null);
        }
        $start = Carbon::parse($a['startAt'])->utc();
        $end = Js::truthy($a['endAt'] ?? null) ? Carbon::parse($a['endAt'])->utc() : null;
        $sameDay = ! $end || ActivityUtils::spDateOf($start) === ActivityUtils::spDateOf($end);
        if (Js::truthy($a['allDay'] ?? null)) {
            return Reports::fmtDate(ActivityUtils::spDateOf($start)).($end && ! $sameDay ? ' - '.Reports::fmtDate(ActivityUtils::spDateOf($end)) : '').' (dia inteiro)';
        }

        return Reports::fmtDateTime($start).($end && ! $end->eq($start)
            ? ' - '.($sameDay ? $end->copy()->setTimezone('America/Sao_Paulo')->format('H:i') : Reports::fmtDateTime($end))
            : '');
    }

    /**
     * Mesmo conjunto de atividades da agenda, apresentado como fichas somente no PDF.
     *
     * @param  array<string, mixed>  $a
     * @param  array<string, mixed>|null  $matter
     * @param  array<string, string>  $roles
     * @return array{kind: string, items: list<array{0: string, 1: ?string}>}
     */
    public static function activityPrintBlock(array $a, ?array $matter, string $responsible, array $roles): array
    {
        $parties = array_map(static fn (array $party) => ['name' => $party['contact']['name'], 'pole' => Matters::matterPartyPole($roles[$party['roleId'] ?? ''] ?? null)], $matter['parties'] ?? []);
        $join = static fn (?string $pole) => implode(', ', array_column(array_filter($parties, static fn (array $party) => $party['pole'] === $pole), 'name'));
        $active = $join('ACTIVE');
        $passive = $join('PASSIVE');
        $others = $join(null);
        $sides = implode(' x ', array_filter([$active, $passive], static fn ($side) => $side !== ''));
        $consultation = $a['consultation'] ?? null;
        $processValue = $matter
            ? 'Ficha '.Matters::formatMatterRecordNumber((int) $matter['recordNumber']).(! empty($matter['cnjNumber']) ? ' - '.Validators::formatCnj($matter['cnjNumber']) : '')
            : ($consultation['subject'] ?? null);

        return ['kind' => 'record', 'items' => [
            ['Atividade', $a['title']],
            ['Data e hora', self::when($a)],
            [$matter ? 'Processo' : ($consultation ? 'Atendimento' : 'Processo'), $processValue],
            ['Juízo', $matter ? Matters::formatMatterCourt($matter) : null],
            ['Partes', implode('; ', array_filter([$sides, $others], static fn ($part) => $part !== ''))],
            ['Responsável', $responsible],
            ['Situação', ! empty($a['overdue']) ? 'A concluir (atrasada)' : Enums::ACTIVITY_STATUS_LABEL[$a['status']]],
        ]];
    }
}
