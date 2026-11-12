<?php

namespace App\Core\Support;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Shared\Permissions;
use Illuminate\Contracts\Support\Arrayable;

/** Visibilidade de processos em consultas SQL e em relações carregadas (core/matter-access.ts). */
final class MatterAccess
{
    /** Campos necessários para aplicar a visibilidade também em relações carregadas. */
    public const MATTER_ACCESS_SELECT = ['visibility', 'createdById', 'responsibleId', 'responsibleTeamId', 'teamId'];

    /** @return array{0: string, 1: list<string>} SQL e valores; aliases são internos e fechados */
    public static function visibleMatterSql(MemberCtx $member, string $alias = 'm'): array
    {
        [$rule, $bindings] = self::matterRuleSql($member, $alias);

        return ["\"$alias\".\"deletedAt\" IS NULL AND $rule", $bindings];
    }

    /** @return array{0: string, 1: list<string>} */
    private static function matterRuleSql(MemberCtx $member, string $alias): array
    {
        if ($member->profile === 'COORDINATOR' && $member->isAdmin) {
            return ['TRUE', []];
        }
        $column = static fn (string $field) => "\"$alias\".\"$field\"";
        $sql = '('.$column('visibility')." = 'PUBLIC' OR ".$column('createdById').' = ? OR '.$column('responsibleId').' = ?';
        $bindings = [$member->userId, $member->userId];
        if ($member->teamIds !== []) {
            $in = ' IN ('.implode(',', array_fill(0, count($member->teamIds), '?')).')';
            // Equipe responsável vê o processo como o usuário responsável; a equipe de acesso só no modo TEAM.
            $sql .= ' OR '.$column('responsibleTeamId').$in;
            $sql .= ' OR ('.$column('visibility')." = 'TEAM' AND ".$column('teamId').$in.')';
            array_push($bindings, ...$member->teamIds, ...$member->teamIds);
        }

        return [$sql.')', $bindings];
    }

    /** @return array{0: string, 1: list<string>} para a linha `item` (alias fechado) de Activity, Document ou Consultation */
    public static function visibleMatterLinkSql(MemberCtx $member, string $item): array
    {
        $column = static fn (string $field) => "\"$item\".\"$field\"";
        [$rule, $ruleBindings] = self::matterRuleSql($member, 'm');
        [$visible, $visibleBindings] = self::visibleMatterSql($member);
        $sql = '(('.$column('matterId').' IS NULL AND '.$column('restrictedMatterId').' IS NULL)'
            .' OR ('.$column('matterId').' IS NULL AND EXISTS (SELECT 1 FROM "Matter" m WHERE m.id = '.$column('restrictedMatterId')." AND $rule))"
            .' OR EXISTS (SELECT 1 FROM "Matter" m WHERE m.id = '.$column('matterId')." AND $visible))";

        return [$sql, [...$ruleBindings, ...$visibleBindings]];
    }

    /** @return array{0: string, 1: list<string>} para a linha `item` (alias fechado) de Activity */
    public static function visibleActivitySql(MemberCtx $member, string $item): array
    {
        [$link, $linkBindings] = self::visibleMatterLinkSql($member, $item);
        [$consultation, $consultationBindings] = self::visibleMatterLinkSql($member, 'c');
        $id = "\"$item\".\"consultationId\"";

        return ["$link AND ($id IS NULL OR EXISTS (SELECT 1 FROM \"Consultation\" c WHERE c.id = $id AND $consultation))", [...$linkBindings, ...$consultationBindings]];
    }

    /**
     * Rótulo do processo quando o usuário pode vê-lo, sem os campos de controle de acesso.
     *
     * @param  array<string, mixed>|object|null  $matter
     * @return array<string, mixed>|null
     */
    public static function visibleMatterLabel(mixed $matter): ?array
    {
        if (! $matter || ! Permissions::canViewMatter(Ctx::member(), $matter)) {
            return null;
        }
        $label = is_array($matter) ? $matter : ($matter instanceof Arrayable ? $matter->toArray() : get_object_vars($matter));
        unset($label['visibility'], $label['createdById'], $label['responsibleId'], $label['responsibleTeamId'], $label['teamId']);

        return $label;
    }
}
