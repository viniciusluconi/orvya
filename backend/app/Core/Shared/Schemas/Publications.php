<?php

namespace App\Core\Shared\Schemas;

use App\Core\Shared\Dates;
use App\Core\Shared\Enums;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Validation\IssueCollector;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/**
 * Pesquisas em diários, publicações e tratamento (packages/shared/src/schemas/publications.ts).
 * `PublicationSuggestion` (atividade sugerida a partir do texto): array com type, title, dueDate?, startAt? e reason?.
 */
class Publications
{
    public const PUBLICATION_STATUSES = ['RECEIVED', 'ASSIGNED', 'REJECTED'];

    public const PUBLICATION_STATUS_LABEL = ['RECEIVED' => 'Recebida', 'ASSIGNED' => 'Concluída', 'REJECTED' => 'Dispensada'];

    /** Única modalidade de pesquisa. As intimações eletrônicas individuais (INTIMACAO) foram descontinuadas. */
    public const PUBLICATION_SEARCH_KINDS = ['DIARIO'];

    public const PUBLICATION_SCOPES = ['ALL', 'ONE_STATE', 'MANY_STATES'];

    public const PUBLICATION_SCOPE_LABEL = ['ALL' => 'Todos os diários', 'ONE_STATE' => 'Um estado', 'MANY_STATES' => 'Diferentes estados'];

    public const PUBLICATION_PERIODS = ['7d', '30d', '90d', '365d', 'all'];

    private static function ufEnum(): Schema
    {
        return Z::enum(Enums::UFS, 'UF inválida');
    }

    private static function optText(int $max): Schema
    {
        return Z::string()->trim()->max($max, "Máximo de $max caracteres")->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    public static function publicationSearch(): Schema
    {
        return Z::object([
            'kind' => Z::enum(self::PUBLICATION_SEARCH_KINDS)->default('DIARIO'),
            'personKind' => Z::enum(['PF', 'PJ'])->default('PF'),
            'name' => Z::string('Obrigatório')->trim()->min(3, 'Informe o nome completo')->max(200, 'Máximo de 200 caracteres'),
            'homonymRisk' => Z::boolean('Obrigatório'),
            'oabNumber' => Z::string()->optional()->nullable()->transform(static function ($v) {
                $digits = Js::truthy($v) ? Validators::onlyDigits($v) : '';

                return $digits !== '' ? $digits : null;
            }),
            'oabUf' => Z::union([self::ufEnum(), Z::literal(''), Z::null()])->optional()->transform(static fn ($v) => Js::truthy($v) ? $v : null),
            'cpf' => Z::string()->optional()->nullable()
                ->refine(static fn ($v) => ! Js::truthy($v) || Validators::isValidCpf($v), 'CPF inválido.')
                ->transform(static fn ($v) => Js::truthy($v) ? Validators::onlyDigits($v) : null),
            'scope' => Z::enum(self::PUBLICATION_SCOPES)->default('ALL'),
            'states' => Z::array(self::ufEnum())->default([]),
            'recipientIds' => Z::array(Z::string()->min(1))->min(1, 'Informe quem recebe as publicações'),
            'isActive' => Z::boolean()->default(true),
        ])->superRefine(static function ($v, IssueCollector $ctx) {
            if ($v['personKind'] === 'PF') {
                if (! Js::truthy($v['oabNumber'])) {
                    $ctx->addIssue(['path' => ['oabNumber'], 'message' => 'Obrigatório']);
                }
                if (! Js::truthy($v['oabUf'])) {
                    $ctx->addIssue(['path' => ['oabUf'], 'message' => 'Obrigatório']);
                }
            }
            if ($v['scope'] === 'ONE_STATE' && count($v['states']) !== 1) {
                $ctx->addIssue(['path' => ['states'], 'message' => 'Selecione um estado']);
            }
            if ($v['scope'] === 'MANY_STATES' && count($v['states']) < 2) {
                $ctx->addIssue(['path' => ['states'], 'message' => 'Selecione ao menos dois estados']);
            }
        });
    }

    /** Tipo da comunicação nas abas da lista: intimações, as demais publicações ou todas (o padrão, para quem não filtra). */
    public const PUBLICATION_KINDS = ['ALL', 'INTIMATION', 'PUBLICATION'];

    public static function publicationListQuery(): Schema
    {
        return Z::object([
            'status' => Z::enum(self::PUBLICATION_STATUSES)->default('RECEIVED'),
            'kind' => Z::enum(self::PUBLICATION_KINDS)->default('ALL'),
            'q' => Z::string()->trim()->optional(),
            'period' => Z::enum(self::PUBLICATION_PERIODS)->default('all'),
            'limit' => Z::coerceNumber()->int()->min(1)->max(100)->default(20),
            'cursor' => Z::string()->optional(),
        ]);
    }

    /** Anterior e próxima na página da publicação: os mesmos filtros da lista de onde ela foi aberta. */
    public static function publicationNeighborsQuery(): Schema
    {
        return Z::object([
            'status' => Z::enum(self::PUBLICATION_STATUSES)->default('RECEIVED'),
            'kind' => Z::enum(self::PUBLICATION_KINDS)->default('ALL'),
            'q' => Z::string()->trim()->optional(),
            'period' => Z::enum(self::PUBLICATION_PERIODS)->default('all'),
        ]);
    }

    /** Contagens das situações (a barra lateral da lista) dentro do tipo escolhido nas abas. */
    public static function publicationCountsQuery(): Schema
    {
        return Z::object([
            'kind' => Z::enum(self::PUBLICATION_KINDS)->default('ALL'),
        ]);
    }

    /** Processo escolhido no formulário, ainda não vinculado: a sugestão de prazo é a dele. */
    public static function publicationSuggestionsQuery(): Schema
    {
        return Z::object(['matterId' => Z::string()->optional()]);
    }

    /** Vínculo da publicação a um processo sem concluí-la (a conclusão a registra nele). */
    public static function publicationLink(): Schema
    {
        return Z::object([
            'matterId' => Z::string('Selecione o processo')->min(1, 'Selecione o processo'),
        ]);
    }

    /** "Não é do escritório": o que fazer com as atividades em aberto criadas da publicação (omitido: a exclusão é recusada se houver). */
    public static function publicationExclude(): Schema
    {
        return Z::object(['cancelActivities' => Z::boolean()->optional()->nullable()]);
    }

    private static function pubDate(): Schema
    {
        $isoDateTime = Common::isoDateTime();

        return Z::string('Obrigatório')->trim()->refine(
            static fn ($v) => Dates::isValidISODate($v)
                || $isoDateTime->safeParse($v)['success']
                || (preg_match('/^\d{2}\/\d{2}\/\d{4}$/D', $v) && Dates::isValidISODate(implode('-', array_reverse(explode('/', $v))))),
            'Data inválida (use AAAA-MM-DD ou DD/MM/AAAA)'
        );
    }

    public static function publicationImportItem(): Schema
    {
        return Z::object([
            'publishedAt' => self::pubDate(),
            'journal' => self::optText(200),
            'content' => Z::string('Obrigatório')->trim()->min(10, 'Conteúdo muito curto')->max(50000),
            'cnjNumber' => Common::cnj(),
        ]);
    }

    /** Importação manual: `items` (JSON) ou `csv` (texto com cabeçalho data;diario;conteudo;cnj; separador `;` ou `,`). */
    public static function publicationImport(): Schema
    {
        return Z::object([
            'items' => Z::array(self::publicationImportItem())->max(500, 'Máximo de 500 publicações por importação')->optional(),
            'csv' => Z::string()->max(5000000)->optional(),
            'searchId' => Z::string()->optional()->nullable(),
        ])->refine(
            static fn ($v) => (isset($v['items']) && count($v['items']) > 0) || (isset($v['csv']) && Js::trim($v['csv']) !== ''),
            ['message' => 'Informe o arquivo ou as publicações', 'path' => ['csv']]
        );
    }

    private static function dateOrNull(): Schema
    {
        return Z::union([Common::isoDate(), Z::literal(''), Z::null()])->optional()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    private static function dateTimeOrNull(): Schema
    {
        return Z::union([Z::string()->datetime(['offset' => true, 'message' => 'Data/hora inválida']), Z::literal(''), Z::null()])->optional()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    public static function publicationActivity(): Schema
    {
        return Z::object([
            'type' => Z::enum(Enums::ACTIVITY_TYPES),
            'title' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(500),
            'dueDate' => self::dateOrNull(),
            'startAt' => self::dateTimeOrNull(),
            'responsibleId' => Z::string('Obrigatório')->min(1, 'Obrigatório'),
            // Aviso com antecedência, como no formulário de atividades.
            'alertAmount' => Z::coerceNumber()->int()->min(1, 'Mínimo 1')->max(365, 'Máximo 365')->optional()->nullable(),
            'alertUnit' => Z::enum(Activities::ALERT_UNITS)->optional(),
        ])->superRefine(static function ($v, IssueCollector $ctx) {
            if ($v['type'] === 'DEADLINE' && ! Js::truthy($v['dueDate'])) {
                $ctx->addIssue(['path' => ['dueDate'], 'message' => 'Informe a data do prazo']);
            }
            if (($v['type'] === 'HEARING' || $v['type'] === 'EVENT') && ! Js::truthy($v['startAt'])) {
                $ctx->addIssue(['path' => ['startAt'], 'message' => 'Informe data e hora']);
            }
        });
    }

    public static function publicationAssign(): Schema
    {
        return Z::object([
            'matterId' => Z::string('Selecione o processo')->min(1, 'Selecione o processo'),
            'createActivities' => Z::array(self::publicationActivity())->max(20)->default([]),
            'workflowId' => Common::optId(),
        ]);
    }
}
