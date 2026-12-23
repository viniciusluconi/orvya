<?php

namespace App\Modules\Monitors;

use App\Core\Shared\Enums;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Busca automática de processos (packages/shared/src/schemas/lawsuit-search.ts). */
final class Schemas
{
    public const LAWSUIT_MONITOR_MODES = ['CNJ', 'COURT_SELECTION', 'OAB_BATCH', 'MODALITY'];

    public const LAWSUIT_MONITOR_STATUSES = ['QUEUED', 'RUNNING', 'PAUSED', 'FOUND', 'NOT_FOUND', 'FAILED', 'LINKED'];

    public const LAWSUIT_MONITOR_STATUS_LABEL = [
        'QUEUED' => 'Na fila', 'RUNNING' => 'Buscando', 'PAUSED' => 'Pausada', 'FAILED' => 'Falhou',
        'FOUND' => 'Encontrado', 'NOT_FOUND' => 'Não encontrado', 'LINKED' => 'Vinculado',
    ];

    public const LAWSUIT_MONITOR_PENDING_STATUSES = ['QUEUED', 'RUNNING'];

    public const MAX_CNJ_PER_SEARCH = 40;

    public const MAX_COURTS_PER_OAB_SEARCH = 40;

    public const OAB_SEARCH_MODALITY_ID = 'djen.oab';

    public const LAWSUIT_SEARCH_GROUPS = ['INDIVIDUAL', 'BATCH', 'LINKS'];

    public const LAWSUIT_SEARCH_KINDS = ['CNJ', 'OAB', 'SOURCE'];

    public const LAWSUIT_SEARCH_STATUS_FILTERS = ['PENDING', 'PAUSED', 'FOUND', 'LINKED', 'NOT_FOUND', 'FAILED'];

    public const LAWSUIT_SEARCH_KIND = [
        'CNJ' => ['label' => 'Pelo número CNJ', 'mode' => 'CNJ', 'modes' => ['CNJ'], 'group' => 'INDIVIDUAL', 'monitorOnImport' => true],
        'OAB' => ['label' => 'Pela OAB', 'mode' => 'OAB_BATCH', 'modes' => ['OAB_BATCH'], 'group' => 'BATCH', 'monitorOnImport' => false],
        'SOURCE' => ['label' => 'Por tribunal ou fonte', 'mode' => 'MODALITY', 'modes' => ['MODALITY', 'COURT_SELECTION'], 'group' => 'INDIVIDUAL', 'monitorOnImport' => false],
    ];

    public static function lawsuitSearchKindOf(?string $mode): ?string
    {
        if (! Js::truthy($mode)) {
            return null;
        }
        if (in_array($mode, self::LAWSUIT_SEARCH_KINDS, true)) {
            return $mode;
        }
        foreach (self::LAWSUIT_SEARCH_KINDS as $kind) {
            if (in_array($mode, self::LAWSUIT_SEARCH_KIND[$kind]['modes'], true)) {
                return $kind;
            }
        }

        return null;
    }

    /** @return list<string> */
    public static function lawsuitSearchGroupModes(string $group): array
    {
        $modes = [];
        foreach (self::LAWSUIT_SEARCH_KINDS as $kind) {
            if (self::LAWSUIT_SEARCH_KIND[$kind]['group'] === $group) {
                array_push($modes, ...self::LAWSUIT_SEARCH_KIND[$kind]['modes']);
            }
        }

        return $modes;
    }

    public static function lawsuitSearchMonitorsOnImport(string $mode): bool
    {
        $kind = self::lawsuitSearchKindOf($mode);

        return $kind !== null && self::LAWSUIT_SEARCH_KIND[$kind]['monitorOnImport'];
    }

    public static function lawsuitSearchResultsTab(string $mode): string
    {
        return self::LAWSUIT_SEARCH_KIND[self::lawsuitSearchKindOf($mode) ?? 'CNJ']['group'] === 'BATCH' ? 'batch' : 'individual';
    }

    public static function lawsuitSearchResultsPath(string $id, string $mode): string
    {
        return '/app/lawsuit-search/results?tab='.self::lawsuitSearchResultsTab($mode).'&search='.rawurlencode($id);
    }

    /** @param string|list<string> $v @return list<string> */
    public static function splitCnjList(string|array $v): array
    {
        $parts = [];
        foreach (is_array($v) ? $v : [$v] as $text) {
            foreach (preg_split('/[,;\n]/', $text) ?: [] as $part) {
                $part = Js::trim($part);
                if ($part !== '') {
                    $parts[] = Validators::onlyDigits($part);
                }
            }
        }

        return $parts;
    }

    public static function oabNumber(): Schema
    {
        return Z::string('Obrigatório')->trim()
            ->transform(static fn ($v) => mb_strtoupper((string) preg_replace('/[.\s\/-]/', '', $v), 'UTF-8'))
            ->pipe(Z::string()->regex('/^\d{2,8}[A-Z]?$/D', 'Informe o número da OAB (ex.: 123456 ou 123456A).'));
    }

    private static function uf(): Schema
    {
        return Z::enum(Enums::UFS, 'Selecione a UF');
    }

    private static function cnjNumbers(): Schema
    {
        return Z::union([Z::string(), Z::array(Z::string())])->superRefine(static function ($v, $ctx) {
            $list = array_values(array_unique(self::splitCnjList($v)));
            if ($list === []) {
                $ctx->addIssue(['message' => 'Informe ao menos um número CNJ']);
            } elseif (count($list) > self::MAX_CNJ_PER_SEARCH) {
                $ctx->addIssue(['message' => 'Máximo de '.self::MAX_CNJ_PER_SEARCH.' números por busca']);
            } else {
                $bad = array_values(array_filter($list, static fn ($n) => ! Validators::isValidCnj($n)));
                if ($bad !== []) {
                    $ctx->addIssue(['message' => 'Número CNJ inválido: '.implode(', ', array_slice($bad, 0, 3)).(count($bad) > 3 ? '…' : '')]);
                }
            }
        });
    }

    public static function create(): Schema
    {
        return Z::discriminatedUnion('mode', [
            Z::object(['mode' => Z::literal('CNJ'), 'cnjNumbers' => self::cnjNumbers()]),
            Z::object([
                'mode' => Z::literal('OAB_BATCH'),
                'oabNumber' => self::oabNumber(),
                'oabUf' => self::uf(),
                'courtIds' => Z::array(Z::string()->min(1))->max(self::MAX_COURTS_PER_OAB_SEARCH, 'Máximo de '.self::MAX_COURTS_PER_OAB_SEARCH.' tribunais')->default([]),
            ]),
            Z::object([
                'mode' => Z::literal('MODALITY'),
                'modalityId' => Z::string('Selecione a fonte')->min(1, 'Selecione a fonte')->max(80),
                'parameters' => Z::record(Z::string(), Z::string()->max(120))->default([]),
            ]),
            Z::object([
                'mode' => Z::literal('COURT_SELECTION'),
                'courtId' => Z::string('Selecione o tribunal ou órgão')->min(1, 'Selecione o tribunal ou órgão'),
                'searchType' => Z::enum(['CNJ', 'OAB']),
                'cnjNumber' => Z::string()->optional()->nullable(),
                'oabNumber' => Z::string()->optional()->nullable(),
                'oabUf' => Z::union([self::uf(), Z::literal(''), Z::null()])->optional(),
            ]),
        ])->superRefine(static function ($v, $ctx) {
            if ($v['mode'] !== 'COURT_SELECTION') {
                return;
            }
            if ($v['searchType'] === 'CNJ' && (! Js::truthy($v['cnjNumber'] ?? null) || ! Validators::isValidCnj($v['cnjNumber']))) {
                $ctx->addIssue(['path' => ['cnjNumber'], 'message' => 'Número CNJ inválido']);
            }
            if ($v['searchType'] === 'OAB') {
                if (! self::oabNumber()->safeParse($v['oabNumber'] ?? '')['success']) {
                    $ctx->addIssue(['path' => ['oabNumber'], 'message' => 'Informe o número da OAB (ex.: 123456 ou 123456A).']);
                }
                if (! Js::truthy($v['oabUf'] ?? null)) {
                    $ctx->addIssue(['path' => ['oabUf'], 'message' => 'Selecione a UF']);
                }
            }
        });
    }

    public static function listQuery(): Schema
    {
        return Z::object([
            'mode' => Z::enum([...self::LAWSUIT_SEARCH_GROUPS, ...self::LAWSUIT_MONITOR_MODES])->optional(),
            'status' => Z::enum([...self::LAWSUIT_SEARCH_STATUS_FILTERS, ...self::LAWSUIT_MONITOR_STATUSES])->optional(),
            'q' => Z::string()->trim()->max(40)->optional()->transform(static fn ($v) => Js::truthy($v) ? $v : Z::undefined()),
            'limit' => Z::coerceNumber()->int()->min(1)->max(100)->default(25),
            'cursor' => Z::string()->optional(),
        ]);
    }

    /** `skipMonitoring`: a escolha explícita de não monitorar, para o tipo de busca que monitora por padrão (`monitorOnImport`). */
    public static function import(): Schema
    {
        return Z::object(['resultIndex' => Z::coerceNumber()->int()->min(0)->default(0), 'monitor' => Z::boolean()->default(false), 'skipMonitoring' => Z::boolean()->default(false)]);
    }

    public static function importBatch(): Schema
    {
        return Z::object([
            'all' => Z::boolean()->default(false),
            'monitor' => Z::boolean()->default(false),
            'skipMonitoring' => Z::boolean()->default(false),
            'resultIndexes' => Z::array(Z::number()->int()->min(0))->max(1000)->default([]),
            'exclude' => Z::array(Z::number()->int()->min(0))->max(1000)->default([]),
        ])->refine(static fn ($b) => $b['all'] || count($b['resultIndexes']) > 0, ['message' => 'Selecione ao menos um processo.', 'path' => ['resultIndexes']]);
    }
}
