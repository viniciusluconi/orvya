<?php

namespace App\Modules\Matters;

use App\Core\Shared\Enums;
use App\Core\Shared\Schemas\Common;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Validation\IssueCollector;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação do módulo de processos (packages/shared/src/schemas/matters.ts). */
final class Schemas
{
    public const MATTER_TYPES = ['LAWSUIT', 'CASE'];

    public const VISIBILITIES = ['PUBLIC', 'PRIVATE', 'TEAM'];

    public const LAST_MOVEMENT_KINDS = ['LAST_MOVEMENT', 'NO_MOVEMENT', 'CREATED', 'DISTRIBUTED', 'CLOSED'];

    public const LAST_MOVEMENT_KIND_LABEL = [
        'LAST_MOVEMENT' => 'Último andamento', 'NO_MOVEMENT' => 'Sem movimento', 'CREATED' => 'Cadastrados',
        'DISTRIBUTED' => 'Distribuídos', 'CLOSED' => 'Encerrados',
    ];

    public const MONITOR_STATUSES = ['LINKED', 'UNLINKED', 'FAILED'];

    public const MONITOR_STATUS_LABEL = ['LINKED' => 'Vinculados', 'UNLINKED' => 'Não vinculados', 'FAILED' => 'Com falha de conexão'];

    public const MATTER_BULK_ACTIONS = ['CHANGE_CLIENT', 'CHANGE_RESPONSIBLE', 'CLOSE', 'ACTIVATE', 'DELETE', 'CREATE_MONITORS', 'UNLINK', 'MARK_IMPORTANT', 'UNMARK_IMPORTANT'];

    /** Particípio usado na mensagem "Os processos selecionados estão sendo <ação>…". */
    public const MATTER_BULK_PROGRESS = [
        'CHANGE_CLIENT' => 'alterados', 'CHANGE_RESPONSIBLE' => 'alterados', 'CLOSE' => 'encerrados', 'ACTIVATE' => 'ativados', 'DELETE' => 'excluídos',
        'CREATE_MONITORS' => 'vinculados ao tribunal', 'UNLINK' => 'desvinculados do tribunal', 'MARK_IMPORTANT' => 'marcados como importantes', 'UNMARK_IMPORTANT' => 'desmarcados como importantes',
    ];

    public const INSTANCE_KINDS = ['APPEAL', 'INCIDENT'];

    public const INSTANCE_KIND_LABEL = ['APPEAL' => 'Recurso', 'INCIDENT' => 'Desdobramento'];

    public const COURT_SEARCH_TYPES = ['CNJ', 'ORIGIN'];

    public const COURT_SEARCH_TYPE_LABEL = ['CNJ' => 'Pelo número do processo (CNJ)', 'ORIGIN' => 'Pelo número de origem'];

    public const DEMAND_RISKS = [1, 2, 3];

    /** Polo da parte: ativo, passivo ou terceiro interessado (vindo da busca no tribunal). */
    public const PARTY_POLES = ['ACTIVE', 'PASSIVE', 'THIRD'];

    public static function matterParty(): Schema
    {
        return Z::object([
            'id' => Z::string()->optional()->nullable(),
            'contactId' => Common::optId(),
            // Nome para criar o contato na hora ("Adicionar <texto>").
            'contactName' => Common::optStr(),
            'roleId' => Common::optId(),
            // Nome para criar a qualificação na hora (sem par).
            'roleName' => Common::optStr(),
            // Polo escolhido no cadastro; ausente nos clientes antigos da API, que seguem pela qualificação.
            'pole' => Z::enum(self::PARTY_POLES)->optional()->nullable(),
            'isClient' => Z::boolean()->default(false),
            'isMainClient' => Z::boolean()->default(false),
        ]);
    }

    /**
     * Linhas de partes: cliente exige contato + qualificação; envolvido exige contato quando a linha foi iniciada.
     *
     * @param  list<array<string, mixed>>  $parties
     * @param  list<string|int>  $base
     */
    public static function validateParties(array $parties, IssueCollector $ctx, array $base = ['parties']): void
    {
        $clients = 0;
        foreach ($parties as $i => $p) {
            $hasContact = Js::truthy($p['contactId'] ?? null) || Js::truthy($p['contactName'] ?? null);
            $hasRole = Js::truthy($p['roleId'] ?? null) || Js::truthy($p['roleName'] ?? null);
            if ($p['isClient']) {
                $clients++;
                if (! $hasContact) {
                    $ctx->addIssue(['path' => [...$base, $i, 'contactId'], 'message' => 'Informe o cliente']);
                }
                if (! $hasRole) {
                    $ctx->addIssue(['path' => [...$base, $i, 'roleId'], 'message' => 'Informe a qualificação']);
                }
            } elseif (! $hasContact && $hasRole) {
                $ctx->addIssue(['path' => [...$base, $i, 'contactId'], 'message' => 'Informe o nome do envolvido']);
            }
        }
        if ($clients === 0) {
            $ctx->addIssue(['path' => [...$base], 'message' => 'Informe ao menos um cliente']);
        }
    }

    /**
     * As mesmas partes, em qualquer ordem: contato, qualificação e marca de cliente.
     *
     * @param  list<array<string, mixed>>  $a
     * @param  list<array<string, mixed>>  $b
     */
    private static function sameParties(array $a, array $b): bool
    {
        $keys = static function (array $parties): array {
            $keys = array_map(static fn (array $p) => json_encode([$p['contactId'] ?? $p['contactName'] ?? null, $p['roleId'] ?? $p['roleName'] ?? null, (bool) $p['isClient'], (bool) $p['isMainClient']]), $parties);
            sort($keys);

            return $keys;
        };

        return $keys($a) === $keys($b);
    }

    private static function matterBase(): Schema
    {
        return Z::object([
            'type' => Z::enum(self::MATTER_TYPES)->default('LAWSUIT'),
            // Compatibilidade com clientes existentes; o título persistido é derivado das partes.
            'title' => Z::string()->trim()->optional()->default(''),
            'parties' => Z::array(self::matterParty())->default([]),
            'instance' => Z::enum(Enums::INSTANCES)->optional()->nullable(),
            'cnjNumber' => Common::cnj(),
            'courtId' => Common::optId(),
            'courtDivision' => Common::optStr(),
            'courtBranch' => Common::optStr(),
            'courtForum' => Common::optStr(),
            'actionType' => Common::optStr(),
            'tribunalUrl' => Z::string()->trim()->optional()->nullable()
                ->refine(static fn ($v) => ! Js::truthy($v) || preg_match('/^https?:\/\/\S+$/iuD', $v) === 1, 'Link inválido')
                ->transform(static fn ($v) => Js::truthy($v) ? $v : null),
            'subject' => Common::optStr(),
            'notes' => Common::optStr(),
            'claimValue' => Common::optMoney(),
            'convictionValue' => Common::optMoney(),
            'distributedAt' => Common::optIsoDate(),
            // Responsável: um usuário OU uma equipe, como nas atividades.
            'responsibleId' => Common::optId(),
            'responsibleTeamId' => Z::string()->optional()->nullable(),
            'visibility' => Z::enum(self::VISIBILITIES)->default('PUBLIC'),
            'teamId' => Common::optId(),
            'fromConsultationId' => Common::optId(),
            // Segredo de justiça; ausente, fica como está.
            'judicialSecrecy' => Z::boolean()->optional(),
        ]);
    }

    /**
     * Cadastro e edição do processo. Na edição, `$stored` traz as partes gravadas: se elas voltam iguais, a exigência de
     * cliente não se aplica, senão o processo importado sem cliente marcado não aceitaria mudança em nenhum outro campo.
     *
     * O mesmo vale para o acesso: excluir a equipe deixa o processo dela sem equipe (`$teamless`).
     *
     * @param  list<array<string, mixed>>|null  $stored
     */
    public static function matter(?array $stored = null, bool $teamless = false): Schema
    {
        return self::matterBase()->superRefine(static function (array $v, IssueCollector $ctx) use ($stored, $teamless) {
            if ($stored === null || ! self::sameParties($v['parties'], $stored)) {
                self::validateParties($v['parties'], $ctx);
            }
            if (! Js::truthy($v['responsibleId'] ?? null) && ! Js::truthy($v['responsibleTeamId'] ?? null)) {
                $ctx->addIssue(['path' => ['responsibleId'], 'message' => 'Selecione o responsável']);
            }
            if ($v['visibility'] === 'TEAM' && ! $teamless && ! Js::truthy($v['teamId'] ?? null)) {
                $ctx->addIssue(['path' => ['teamId'], 'message' => 'Selecione a equipe']);
            }
        });
    }

    public static function matterLookup(): Schema
    {
        return Z::object([
            'cnjNumber' => Z::string()->transform(static fn ($v) => Validators::onlyDigits($v))->refine(static fn ($v) => Validators::isValidCnj($v), 'Número CNJ inválido'),
            'courtId' => Common::optId(),
        ]);
    }

    public static function matterFilters(): Schema
    {
        return Z::object([
            'status' => Z::enum(['ACTIVE', 'CLOSED', 'ALL'])->default('ACTIVE'),
            'lastMovement' => Z::object(['kind' => Z::enum(self::LAST_MOVEMENT_KINDS), 'from' => Common::optIsoDate(), 'to' => Common::optIsoDate()])->optional()->nullable(),
            'responsibleIds' => Z::array(Z::string())->default([]),
            // Aba "Sem responsável" das visões: processo sem pessoa responsável (só de equipe).
            'unassigned' => Z::boolean()->optional()->nullable(),
            'clientIds' => Z::array(Z::string())->default([]),
            'teamId' => Common::optId(),
            'type' => Z::enum(['LAWSUIT', 'CASE', 'ALL'])->default('ALL'),
            'important' => Z::boolean()->optional()->nullable(),
            'monitorStatus' => Z::array(Z::enum(self::MONITOR_STATUSES))->default([]),
            'instances' => Z::array(Z::enum(Enums::INSTANCES))->default([]),
            'tagIds' => Z::array(Z::string())->max(50)->default([]),
            'q' => Z::string()->trim()->optional()->nullable(),
        ]);
    }

    public static function matterSearch(): Schema
    {
        return self::matterFilters()->extend([
            'sort' => Z::string()->optional(),
            'limit' => Z::coerceNumber()->int()->min(1)->max(200)->default(25),
            'cursor' => Z::string()->optional()->nullable(),
        ]);
    }

    public static function matterBulk(): Schema
    {
        return Z::object([
            'action' => Z::enum(self::MATTER_BULK_ACTIONS),
            'ids' => Z::array(Z::string())->min(1, 'Selecione ao menos um processo')->max(500, 'Máximo de 500 processos por vez'),
            // `.prefault({})` do original: objeto ausente é validado como vazio, e os campos ficam null.
            'params' => Z::object(['clientId' => Common::optId(), 'roleId' => Common::optId(), 'responsibleId' => Common::optId()])
                ->default(['clientId' => null, 'roleId' => null, 'responsibleId' => null]),
        ])->superRefine(static function (array $v, IssueCollector $ctx) {
            if ($v['action'] === 'CHANGE_CLIENT' && ! Js::truthy($v['params']['clientId'] ?? null)) {
                $ctx->addIssue(['path' => ['params', 'clientId'], 'message' => 'Selecione o cliente']);
            }
            if ($v['action'] === 'CHANGE_RESPONSIBLE' && ! Js::truthy($v['params']['responsibleId'] ?? null)) {
                $ctx->addIssue(['path' => ['params', 'responsibleId'], 'message' => 'Selecione o responsável']);
            }
        });
    }

    public static function matterImportant(): Schema
    {
        return Z::object(['important' => Z::boolean()]);
    }

    public static function matterHonoraryBanner(): Schema
    {
        return Z::object(['dismissed' => Z::boolean()->default(true)]);
    }

    public static function matterCurrentInstance(): Schema
    {
        return Z::object(['instance' => Z::enum(Enums::INSTANCES)]);
    }

    public static function matterAttach(): Schema
    {
        return Z::object(['childId' => Common::id()]);
    }

    public static function matterAttachTo(): Schema
    {
        return Z::object(['parentId' => Common::id()]);
    }

    public static function matterPartyUpsert(): Schema
    {
        return self::matterParty()->superRefine(static function (array $p, IssueCollector $ctx) {
            if (! Js::truthy($p['contactId'] ?? null) && ! Js::truthy($p['contactName'] ?? null)) {
                $ctx->addIssue(['path' => ['contactId'], 'message' => 'Informe o nome do envolvido']);
            }
            if ($p['isClient'] && ! Js::truthy($p['roleId'] ?? null) && ! Js::truthy($p['roleName'] ?? null)) {
                $ctx->addIssue(['path' => ['roleId'], 'message' => 'Informe a qualificação']);
            }
        });
    }

    public static function matterInstance(): Schema
    {
        return Z::object([
            'monitor' => Z::boolean()->default(false),
            'kind' => Z::enum(self::INSTANCE_KINDS),
            'mode' => Z::enum(['AUTO', 'MANUAL'])->default('MANUAL'),
            // Instância de origem: id de MatterInstance ou null (instância principal do processo).
            'parentId' => Common::optId(),
            'instance' => Z::enum(Enums::INSTANCES, 'Obrigatório'),
            'courtId' => Z::string('Obrigatório')->min(1, 'Obrigatório'),
            'searchType' => Z::enum(self::COURT_SEARCH_TYPES)->optional()->nullable(),
            'cnjNumber' => Common::cnj(),
        ])->superRefine(static function (array $v, IssueCollector $ctx) {
            if ($v['mode'] === 'AUTO' && ! Js::truthy($v['searchType'] ?? null)) {
                $ctx->addIssue(['path' => ['searchType'], 'message' => 'Obrigatório']);
            }
            if ($v['mode'] === 'AUTO' && ($v['searchType'] ?? null) === 'CNJ' && ! Js::truthy($v['cnjNumber'] ?? null)) {
                $ctx->addIssue(['path' => ['cnjNumber'], 'message' => 'Obrigatório']);
            }
        });
    }

    // ---------------- Históricos (andamentos) ----------------

    public static function movement(): Schema
    {
        return Z::object([
            'contentHtml' => Z::string('Obrigatório')->min(1, 'Obrigatório'),
            'responsibleId' => Common::optId(),
            'date' => Common::isoDate(),
            'time' => Z::string()->optional()->nullable()
                ->refine(static fn ($v) => ! Js::truthy($v) || preg_match('/^([01][0-9]|2[0-3]):[0-5][0-9]$/D', $v) === 1, 'Hora inválida')
                ->transform(static fn ($v) => Js::truthy($v) ? $v : null),
            'instanceId' => Common::optId(),
            'shareWithClient' => Z::boolean()->default(false),
        ]);
    }

    public static function movementsQuery(): Schema
    {
        return Z::object([
            'limit' => Z::coerceNumber()->int()->min(1)->max(200)->default(25),
            'cursor' => Z::string()->optional(),
            'q' => Z::string()->optional(),
            // PUBLICATION: só as publicações vinculadas (aba Publicações do processo); NOT_PUBLICATION: os andamentos sem elas.
            'source' => Z::enum(['MANUAL', 'AUTOMATIC', 'PUBLICATION', 'NOT_PUBLICATION', 'ALL'])->default('ALL'),
            'instanceId' => Z::string()->optional(),
            'matterId' => Z::string()->optional(),
        ]);
    }

    public static function movementPositionQuery(): Schema
    {
        return self::movementsQuery()->pick(['q', 'source', 'instanceId']);
    }

    // ---------------- Valores (demandas) ----------------

    private static function optPct(): Schema
    {
        return Z::union([Z::string(), Z::number()])->optional()->nullable()
            ->transform(static fn ($v) => ($v === '' || $v === null) ? null : preg_replace('/,/', '.', (string) $v, 1))
            ->refine(static fn ($v) => $v === null || (preg_match('/^[0-9]+(\.[0-9]{1,4})?$/D', $v) === 1 && Js::number($v) <= 1000), 'Percentual inválido');
    }

    private static function optType(): Schema
    {
        return Z::coerceNumber()->int()->min(1)->max(2)->optional()->nullable()->or(Z::literal('')->transform(static fn () => null));
    }

    public static function demand(): Schema
    {
        return Z::object([
            'subject' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(300),
            'originalValue' => Common::money(),
            'baseDate' => Common::isoDate(),
            'indexCode' => Common::optStr(),
            'interestType' => self::optType(),
            'interestPct' => self::optPct(),
            'penaltyType' => self::optType(),
            'penaltyPct' => self::optPct(),
            'risk' => Z::coerceNumber()->int()->min(1)->max(3)->optional()->nullable()->or(Z::literal('')->transform(static fn () => null)),
            'provisionPct' => self::optPct(),
        ]);
    }
}
