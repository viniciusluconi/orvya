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
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;

/** Impressão de atividades em fichas de PDF (activity-print.ts). */
final class ActivityPrint
{
    public const ZONE = 'America/Sao_Paulo';

    private const MAX = 3000;

    /** @param array<string, mixed> $q */
    public static function activityPrintPdf(ActivitiesService $svc, array $q): string
    {
        if ($svc->reportCount($q) > self::MAX) {
            throw Errors::rule('REPORT_LIMIT', 'O PDF permite até 3.000 atividades. Refine os filtros ou exporte a planilha, que não tem esse limite.');
        }
        $items = iterator_to_array($svc->reportItems($q), false);
        $zone = ActivitiesService::reportZone();
        $matterIds = array_values(array_unique(array_filter(array_column($items, 'matterId'))));
        $matters = $matterIds
            ? Matter::query()->whereIn('id', $matterIds)->whereNull('deletedAt')->where(ActivityUtils::visibleMatterWhere(Ctx::member()))
                ->with(['parties' => static fn ($p) => $p->orderBy('id')->select(['id', 'matterId', 'roleId', 'contactId', 'pole']), 'parties.contact:id,name'])
                ->get(['id', 'recordNumber', 'cnjNumber', 'courtDivision', 'courtBranch', 'courtForum'])
            : collect();
        $byMatter = [];
        $roleIds = [];
        foreach ($matters as $matter) {
            $row = $matter->toArray();
            $row['parties'] = $matter->parties->map(static fn ($party) => ['roleId' => $party->roleId, 'pole' => $party->pole, 'contact' => ['name' => $party->contact->name]])->all();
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
        $label = ActivitiesService::reportZoneLabel($zone);
        $subtitle = implode(' · ', array_filter([$period, $label === null ? null : Str::ucfirst($label)])) ?: null;
        $blocks = $items !== []
            ? array_map(static fn (array $a) => self::activityPrintBlock(
                $a,
                $byMatter[$a['matterId'] ?? ''] ?? null,
                $a['responsibleName'],
                $roleNames,
                $zone,
            ), $items)
            : [['kind' => 'text', 'text' => 'Nenhuma atividade encontrada para os filtros selecionados.', 'muted' => true]];

        return Reports::buildPdf(array_filter(['title' => 'Atividades', 'subtitle' => $subtitle, 'office' => $tenantName, 'blocks' => $blocks], static fn ($v) => $v !== null));
    }

    public static function instant(string $at, string $zone): string
    {
        return Carbon::parse($at)->setTimezone($zone)->format('d/m/Y, H:i');
    }

    /**
     * Início e fim no fuso da pessoa. O dia inteiro é o mesmo em qualquer fuso e sai sem horário; o fim fica vazio quando
     * não acrescenta nada.
     *
     * @param  array<string, mixed>  $a
     * @return array{0: string, 1: string}
     */
    public static function span(array $a, string $zone): array
    {
        if (! Js::truthy($a['startAt'] ?? null)) {
            return [Reports::fmtDate($a['dueDate'] ?? null), ''];
        }
        $end = Js::truthy($a['endAt'] ?? null) ? $a['endAt'] : null;
        if (Js::truthy($a['allDay'] ?? null)) {
            $day = static fn (string $at) => Reports::fmtDate(ActivityUtils::spDateOf(Carbon::parse($at)->utc()));

            return [$day($a['startAt']), $end !== null && $day($end) !== $day($a['startAt']) ? $day($end) : ''];
        }

        return [self::instant($a['startAt'], $zone), $end !== null ? self::instant($end, $zone) : ''];
    }

    /** @param array<string, mixed> $a */
    private static function when(array $a, string $zone): string
    {
        [$start, $end] = self::span($a, $zone);
        if (Js::truthy($a['startAt'] ?? null) && Js::truthy($a['allDay'] ?? null)) {
            return $start.($end !== '' ? " - $end" : '').' (dia inteiro)';
        }
        if ($end === '' || $end === $start) {
            return $start;
        }
        // No mesmo dia, basta a hora do fim.
        [$startDay, $endDay] = [strtok($start, ','), strtok($end, ',')];

        return "$start - ".($startDay === $endDay ? substr($end, -5) : $end);
    }

    /**
     * Mesmo conjunto de atividades da agenda, apresentado como fichas somente no PDF.
     *
     * @param  array<string, mixed>  $a
     * @param  array<string, mixed>|null  $matter
     * @param  array<string, string>  $roles
     * @param  string  $zone  fuso dos horários
     * @return array{kind: string, items: list<array{0: string, 1: ?string}>}
     */
    public static function activityPrintBlock(array $a, ?array $matter, string $responsible, array $roles, string $zone = self::ZONE): array
    {
        $parties = array_map(static fn (array $party) => ['name' => $party['contact']['name'], 'pole' => $party['pole'] ?? Matters::matterPartyPole($roles[$party['roleId'] ?? ''] ?? null)], $matter['parties'] ?? []);
        $join = static fn (?string ...$poles) => implode(', ', array_column(array_filter($parties, static fn (array $party) => in_array($party['pole'], $poles, true)), 'name'));
        $active = $join('ACTIVE');
        $passive = $join('PASSIVE');
        $others = $join(null, 'THIRD');
        $sides = implode(' x ', array_filter([$active, $passive], static fn ($side) => $side !== ''));
        $consultation = $a['consultation'] ?? null;
        $processValue = $matter
            ? 'Ficha '.Matters::formatMatterRecordNumber((int) $matter['recordNumber']).(! empty($matter['cnjNumber']) ? ' - '.Validators::formatCnj($matter['cnjNumber']) : '')
            : ($consultation['subject'] ?? null);

        $done = $a['status'] === 'DONE';
        $closing = $a['status'] === 'OPEN' || ! Js::truthy($a['completedAt'] ?? null) ? [] : [
            [$done ? 'Concluída em' : 'Cancelada em', self::instant($a['completedAt'], $zone).(Js::truthy($a['completedByName'] ?? null) ? ', por '.$a['completedByName'] : '')],
            ...(Js::truthy($a['completionResult'] ?? null) ? [[$done ? 'Resultado' : 'Motivo', $a['completionResult']]] : []),
        ];

        return ['kind' => 'record', 'items' => [
            ['Atividade', $a['title']],
            ['Data e hora', self::when($a, $zone)],
            [$matter ? 'Processo' : ($consultation ? 'Atendimento' : 'Processo'), $processValue],
            ['Juízo', $matter ? Matters::formatMatterCourt($matter) : null],
            ['Partes', implode('; ', array_filter([$sides, $others], static fn ($part) => $part !== ''))],
            ['Responsável', $responsible],
            ['Situação', ! empty($a['overdue']) ? 'A concluir (atrasada)' : Enums::ACTIVITY_STATUS_LABEL[$a['status']]],
            ...$closing,
        ]];
    }
}
