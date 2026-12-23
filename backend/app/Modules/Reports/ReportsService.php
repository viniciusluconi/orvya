<?php

namespace App\Modules\Reports;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\Permissions;
use App\Core\Shared\Schemas\Activities;
use App\Core\Support\Js;
use App\Core\Support\Reports;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;
use App\Models\Tenant;
use App\Modules\Activities\ActivitiesService;
use App\Modules\Activities\ActivityPrint;
use App\Modules\Asaas\TenantChargesService;
use App\Modules\Consultations\ConsultationsService;
use App\Modules\Consultations\Schemas as ConsultationSchemas;
use App\Modules\Contacts\ContactsService;
use App\Modules\Contacts\Schemas as ContactSchemas;
use App\Modules\Efi\EfiAccountService;
use App\Modules\Financial\CashFlowService;
use App\Modules\Financial\Schemas;
use App\Modules\Matters\DemandsService;
use App\Modules\Matters\MatterOverviewService;
use App\Modules\Matters\MattersService;
use App\Modules\Matters\Schemas as MatterSchemas;

/** Central de relatórios: contagem antes de gerar, PDF em fichas e planilha de atendimentos (reports.service.ts). */
class ReportsService
{
    public const REPORT_TYPES = ['activities', 'matters', 'contacts', 'consultations', 'parties', 'values', 'cash-flow', 'charges', 'statement'];

    private const TITLES = [
        'activities' => 'Atividades', 'matters' => 'Processos', 'contacts' => 'Contatos', 'consultations' => 'Atendimentos', 'parties' => 'Partes do processo',
        'values' => 'Valores do processo', 'cash-flow' => 'Fluxo de caixa', 'charges' => 'Cobranças', 'statement' => 'Extrato',
    ];

    public function __construct(private ActivitiesService $activities) {}

    public static function reportType(): Schema
    {
        return Z::enum(self::REPORT_TYPES);
    }

    private static function matterId(array $f): string
    {
        return Z::object(['matterId' => Z::string()->min(1, 'Selecione o processo.')])->parse($f)['matterId'];
    }

    private static function accountId(array $f): string
    {
        return Z::object(['accountId' => Z::string()->min(1, 'Selecione a conta.')])->parse($f)['accountId'];
    }

    /** `{ ...f, ...override, cursor: undefined }`: o cursor nunca vem dos filtros salvos. @param array<string, mixed> $f @param array<string, mixed> $override */
    private static function withoutCursor(array $f, array $override): array
    {
        unset($f['cursor']);

        return array_merge($f, $override);
    }

    /** @return array<string, mixed> */
    public static function parseReportFilters(mixed $raw): array
    {
        $text = match (true) {
            $raw === null => '{}',
            is_array($raw) => array_is_list($raw) ? implode(',', $raw) : '[object Object]',
            default => (string) $raw,
        };
        $object = json_decode($text);
        if (json_last_error() !== JSON_ERROR_NONE || ! is_object($object)) {
            throw Errors::field('filters', 'Filtros inválidos.');
        }
        $value = json_decode($text, true);
        $period = $value['lastMovement'] ?? $value;
        $from = is_array($period) ? ($period['from'] ?? null) : null;
        $to = is_array($period) ? ($period['to'] ?? null) : null;
        if (Js::truthy($from) && Js::truthy($to) && (is_string($from) && is_string($to) ? strcmp($from, $to) > 0 : $from > $to)) {
            throw Errors::field('from', 'A data inicial deve ser anterior ou igual à final.');
        }

        return $value;
    }

    private function access(string $type): void
    {
        if ($type === 'cash-flow') {
            FeatureAccess::require('financial', Ctx::tenantId());
        }
        if (in_array($type, ['cash-flow', 'charges', 'statement'], true) && ! Permissions::can(Ctx::member(), 'financial.access')) {
            throw Errors::forbidden();
        }
    }

    public function count(string $type, mixed $raw = null): array
    {
        $this->access($type);
        $f = self::parseReportFilters($raw);
        $count = 0;
        $unit = 'registros';
        switch ($type) {
            case 'activities':
                $count = $this->activities->list(Activities::activityListQuery()->parse(self::withoutCursor($f, ['view' => 'list', 'limit' => 1])))['total'] ?? 0;
                break;
            case 'contacts':
                $count = app(ContactsService::class)->list(ContactSchemas::query()->parse(self::withoutCursor($f, ['limit' => 1])))['total'] ?? 0;
                break;
            case 'matters':
                if (($f['model'] ?? null) === 'DETAIL') {
                    app(MattersService::class)->get(self::matterId($f));
                    $count = 1;
                } else {
                    $count = app(MattersService::class)->search(MatterSchemas::matterSearch()->parse(self::withoutCursor($f, ['limit' => 1])))['total'] ?? 0;
                }
                break;
            case 'consultations':
                $count = app(ConsultationsService::class)->list(ConsultationSchemas::listQuery()->parse(self::withoutCursor($f, ['limit' => 1])))['total'] ?? 0;
                break;
            case 'parties':
                $count = count(app(MattersService::class)->get(self::matterId($f))['parties']);
                break;
            case 'values':
                $count = count(app(DemandsService::class)->list(self::matterId($f))['items']);
                break;
            case 'cash-flow':
                $count = count(app(CashFlowService::class)->compute(Schemas::cashFlowQuery()->parse($f))['months']);
                $unit = 'meses';
                break;
            case 'charges':
                ['chargeCount' => $count, 'mirror' => $mirror] = app(TenantChargesService::class)->list(\App\Modules\Asaas\Schemas::chargeListQuery()->parse(array_merge($f, ['page' => 1, 'pageSize' => 1])));
                break;
            case 'statement':
                $count = app(EfiAccountService::class)->statement(self::accountId($f), \App\Modules\Efi\Schemas::statementQuery()->parse(array_merge($f, ['page' => 1, 'pageSize' => 1])))['total'];
                break;
        }

        return ['count' => $count, 'unit' => $unit] + (isset($mirror) ? ['mirror' => $mirror] : []);
    }

    /** @param array<string, mixed> $f @return list<array<string, mixed>> */
    private function consultationRecords(array $f): array
    {
        $consultations = app(ConsultationsService::class);
        $q = ConsultationSchemas::listQuery()->parse(self::withoutCursor($f, ['limit' => 200]));
        $first = $consultations->list($q);
        if (($first['total'] ?? 0) > 3000) {
            throw Errors::rule('REPORT_LIMIT', 'O relatório permite até 3.000 atendimentos. Refine os filtros.');
        }
        $items = $first['items'];
        $cursor = $first['nextCursor'];
        while ($cursor) {
            $page = $consultations->list(array_merge($q, ['cursor' => $cursor]));
            array_push($items, ...$page['items']);
            $cursor = $page['nextCursor'];
        }
        $blocks = [];
        foreach ($items as $item) {
            $c = $consultations->get($item['id']);
            $rows = [
                ['Atendimento', $c['subject']],
                ['Clientes', implode(', ', array_column($c['clients'], 'name'))],
                ['Situação', ConsultationSchemas::CONSULTATION_STATUS_LABEL[$c['status']] ?? null],
                ['Processo', $c['matter']['title'] ?? null],
                ['Responsável', $c['responsibleName'] ?? null],
                ['Criado em', Reports::fmtDate($c['createdAt'])],
                ['Encerrado em', Reports::fmtDate($c['closedAt'] ?? null)],
            ];
            foreach ($c['notes'] as $note) {
                $rows[] = ['Registro', Reports::fmtDateTime($note['occurredAt']).' · '.($note['authorName'] ?? '')."\n".Reports::htmlToText($note['contentHtml'])];
            }
            $blocks[] = ['kind' => 'record', 'items' => $rows];
        }

        return $blocks;
    }

    /** @return array{buf: string, name: string} */
    public function print(string $type, mixed $raw = null): array
    {
        $this->access($type);
        $f = self::parseReportFilters($raw);
        $blocks = [];
        if ($type === 'activities') {
            return ['buf' => ActivityPrint::activityPrintPdf($this->activities, Activities::activityListQuery()->parse($f)), 'name' => 'atividades.pdf'];
        }
        if ($type === 'matters') {
            $model = Z::enum(['LISTA', 'FICHA', 'RESUMO', 'DETAIL'])->default('LISTA')->parse(array_key_exists('model', $f) ? $f['model'] : Z::undefined());
            if ($model === 'DETAIL') {
                return app(MatterOverviewService::class)->report(self::matterId($f));
            }

            return app(MatterOverviewService::class)->print($model, MatterSchemas::matterFilters()->parse($f), is_string($f['sort'] ?? null) ? $f['sort'] : null);
        }
        if ($type === 'contacts') {
            $blocks = ReportData::spreadsheetRecords(app(ContactsService::class)->exportXlsx(ContactSchemas::query()->parse($f)));
        } elseif ($type === 'parties') {
            $blocks = ReportData::spreadsheetRecords(app(MatterOverviewService::class)->exportParties(self::matterId($f))['buf']);
        } elseif ($type === 'values') {
            $blocks = ReportData::spreadsheetRecords(app(DemandsService::class)->exportXlsx(self::matterId($f))['buf']);
        } elseif ($type === 'charges') {
            $blocks = ReportData::spreadsheetRecords(app(TenantChargesService::class)->exportCsv(\App\Modules\Asaas\Schemas::chargeListQuery()->parse($f)), true);
        } elseif ($type === 'statement') {
            $blocks = ReportData::spreadsheetRecords(app(EfiAccountService::class)->exportCsv(self::accountId($f), \App\Modules\Efi\Schemas::statementQuery()->parse($f)), true);
        } elseif ($type === 'consultations') {
            $blocks = $this->consultationRecords($f);
        } elseif ($type === 'cash-flow') {
            $cf = app(CashFlowService::class)->compute(Schemas::cashFlowQuery()->parse($f));
            foreach ($cf['months'] as $month) {
                $value = static fn (array $cells) => 'Realizado: '.Reports::fmtMoney($cells[$month['index']]['realized']).' / Previsto: '.Reports::fmtMoney($cells[$month['index']]['forecast']);
                $name = static fn (array $row) => implode(' / ', array_filter([$row['parentName'] ?? null, $row['name'] ?? null], Js::truthy(...)));
                $items = [['Mês', "{$month['label']} de {$cf['year']}"], ['Saldo anterior', $value($cf['openingBalance'])]];
                foreach ($cf['inflows'] as $row) {
                    $items[] = ['Entrada: '.$name($row), $value($row['values'])];
                }
                $items[] = ['Total de entradas', $value($cf['inflowTotal'])];
                foreach ($cf['outflows'] as $row) {
                    $items[] = ['Saída: '.$name($row), $value($row['values'])];
                }
                $items[] = ['Total de saídas', $value($cf['outflowTotal'])];
                if (! empty($cf['transfers'])) {
                    $items[] = ['Transferências', $value($cf['transfers'])];
                }
                $items[] = ['Saldo do período', $value($cf['periodBalance'])];
                $items[] = ['Saldo final', $value($cf['closingBalance'])];
                $blocks[] = ['kind' => 'record', 'items' => $items];
            }
        } else {
            throw Errors::field('type', 'Use a impressão de atividades para este relatório.');
        }
        $office = Tenant::admin()->where('id', Ctx::tenantId())->value('name');
        $buf = Reports::buildPdf(array_filter([
            'title' => self::TITLES[$type], 'office' => $office,
            'blocks' => $blocks !== [] ? $blocks : [['kind' => 'text', 'muted' => true, 'text' => 'Nenhum registro encontrado para os filtros selecionados.']],
        ], static fn ($v) => $v !== null));

        return ['buf' => $buf, 'name' => "$type.pdf"];
    }

    public function exportConsultations(mixed $raw = null): string
    {
        $blocks = $this->consultationRecords(self::parseReportFilters($raw));
        $fields = ['Atendimento', 'Clientes', 'Situação', 'Processo', 'Responsável', 'Criado em', 'Encerrado em', 'Registro'];
        $rows = [];
        foreach ($blocks as $block) {
            $row = [];
            foreach ($block['items'] as [$key, $value]) {
                $row[$key] = $value;
            }
            // O PDF preserva cada registro; a planilha reúne as notas na mesma célula.
            $row['Registro'] = implode("\n\n", array_column(array_filter($block['items'], static fn (array $item) => $item[0] === 'Registro'), 1));
            $rows[] = $row;
        }

        return Reports::buildXlsx('Atendimentos', array_map(static fn (string $key) => ['key' => $key, 'header' => $key, 'width' => $key === 'Registro' ? 80 : 28], $fields), $rows);
    }
}
