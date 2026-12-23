<?php

namespace App\Core\Shared;

use App\Core\Context\MemberCtx;

/**
 * Matriz de permissões do escritório e da plataforma (packages/shared/src/permissions.ts).
 * Registros (`$a`, `$r`, `$x`) podem ser Model, array ou objeto: os campos são lidos com data_get.
 */
final class Permissions
{
    public const PLATFORM_AREAS = ['CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS'];

    public const PLATFORM_AREA_LABEL = ['CLIENTS' => 'Clientes', 'BILLING' => 'Cobrança', 'PLATFORM' => 'Plataforma', 'OPERATIONS' => 'Operação'];

    public const PLATFORM_ROLE_PERMISSIONS = [
        'SUPER_ADMIN' => ['platform.read', 'platform.write', 'platform.superadmins.manage', 'platform.billing.write', 'platform.impersonate', 'platform.impersonate.readonly', 'platform.ops.read', 'platform.ops.write', 'platform.tenants.delete'],
        // Suporte só lê o painel.
        'SUPPORT' => ['platform.read', 'platform.impersonate.readonly', 'platform.ops.read'],
    ];

    public const PLATFORM_ACCESS_PRESETS = [
        'SUPPORT' => ['label' => 'Atendimento', 'description' => 'Consulta de clientes e acesso aos escritórios somente para leitura.', 'role' => 'SUPPORT', 'areas' => ['CLIENTS']],
        'COMMERCIAL' => ['label' => 'Comercial e cobrança', 'description' => 'Clientes, condições comerciais, planos e cobranças.', 'role' => 'SUPER_ADMIN', 'areas' => ['CLIENTS', 'BILLING']],
        'MANAGEMENT' => ['label' => 'Gestão', 'description' => 'Operação comercial, integrações da plataforma, atividades e configurações.', 'role' => 'SUPER_ADMIN', 'areas' => ['CLIENTS', 'BILLING', 'PLATFORM']],
        'TECHNICAL' => ['label' => 'Operação técnica', 'description' => 'Buscas judiciais, índices, versões do sistema e GitHub.', 'role' => 'SUPER_ADMIN', 'areas' => ['OPERATIONS']],
    ];

    private static function isCoordinator(MemberCtx $m): bool
    {
        return $m->profile === 'COORDINATOR';
    }

    private static function isLegalType(?string $type): bool
    {
        return $type === 'DEADLINE' || $type === 'HEARING';
    }

    private static function isResponsible(MemberCtx $m, mixed $a): bool
    {
        $team = data_get($a, 'responsibleTeamId');

        return data_get($a, 'responsibleId') === $m->userId || (! empty($team) && in_array($team, $m->teamIds, true));
    }

    public static function can(MemberCtx $m, string $action): bool
    {
        return match ($action) {
            'admin.access', 'plan.manage' => $m->isAdmin,
            'financial.access' => $m->canAccessFinancial,
            'honoraries.access' => $m->canAccessHonoraries || $m->canAccessFinancial,
            'publications.access', 'activity.create.legal' => $m->profile !== 'COLLABORATOR',
            'records.create' => true,
            'records.editOthers' => self::isCoordinator($m),
            default => false,
        };
    }

    public static function canCreateActivity(MemberCtx $m, string $type): bool
    {
        return self::isLegalType($type) ? $m->profile !== 'COLLABORATOR' : true;
    }

    public static function canEditActivity(MemberCtx $m, mixed $a): bool
    {
        if (self::isCoordinator($m)) {
            return true;
        }
        $createdById = data_get($a, 'createdById');
        if (self::isLegalType(data_get($a, 'type'))) {
            if ($m->profile === 'COLLABORATOR') {
                return false;
            }
            if ($m->profile === 'SUPERVISED_LAWYER') {
                return $createdById === $m->userId;
            }

            return self::isResponsible($m, $a) || $createdById === $m->userId;
        }
        if ($m->profile === 'AUTONOMOUS_LAWYER') {
            return $createdById === $m->userId || self::isResponsible($m, $a);
        }

        return $createdById === $m->userId;
    }

    public static function canCompleteActivity(MemberCtx $m, mixed $a): bool
    {
        $type = data_get($a, 'type');
        // Registro não se conclui nem se cancela.
        if ($type === 'RECORD') {
            return false;
        }
        if (self::isCoordinator($m)) {
            return true;
        }
        $involved = self::isResponsible($m, $a) || in_array($m->userId, (array) (data_get($a, 'participantIds') ?? []), true);
        if (self::isLegalType($type)) {
            if ($m->profile === 'COLLABORATOR') {
                return false;
            }
            if ($m->profile === 'SUPERVISED_LAWYER') {
                return data_get($a, 'createdById') === $m->userId;
            }

            return self::isResponsible($m, $a);
        }
        if ($m->profile === 'COLLABORATOR') {
            return self::isResponsible($m, $a);
        }
        // O advogado com autonomia também conclui o que criou para outra pessoa, como já edita.
        if ($m->profile === 'AUTONOMOUS_LAWYER' && data_get($a, 'createdById') === $m->userId) {
            return true;
        }

        return $involved;
    }

    public static function canDeleteActivity(MemberCtx $m, mixed $a): bool
    {
        if (self::isCoordinator($m)) {
            return true;
        }
        if (self::isLegalType(data_get($a, 'type')) && $m->profile === 'COLLABORATOR') {
            return false;
        }

        return data_get($a, 'createdById') === $m->userId;
    }

    public static function canViewMatter(MemberCtx $m, mixed $x): bool
    {
        $visibility = data_get($x, 'visibility');
        if ($visibility === 'PUBLIC') {
            return true;
        }
        if (self::isCoordinator($m) && $m->isAdmin) {
            return true;
        }
        $responsibleTeam = data_get($x, 'responsibleTeamId');
        $own = data_get($x, 'createdById') === $m->userId || data_get($x, 'responsibleId') === $m->userId
            || (! empty($responsibleTeam) && in_array($responsibleTeam, $m->teamIds, true))
            || in_array($m->userId, (array) (data_get($x, 'participantIds') ?? []), true);
        if ($visibility === 'PRIVATE') {
            return $own;
        }
        $team = data_get($x, 'teamId');

        return $own || (! empty($team) && in_array($team, $m->teamIds, true));
    }

    public static function canEditRecord(MemberCtx $m, mixed $r): bool
    {
        if (self::isCoordinator($m)) {
            return true;
        }
        $createdById = data_get($r, 'createdById');
        if ($m->profile === 'COLLABORATOR') {
            return $createdById === $m->userId;
        }

        // Registro com equipe responsável (processo): os membros dela respondem como o usuário responsável.
        $responsibleTeam = data_get($r, 'responsibleTeamId');

        return $createdById === $m->userId || data_get($r, 'responsibleId') === $m->userId
            || (! empty($responsibleTeam) && in_array($responsibleTeam, $m->teamIds, true));
    }

    public static function canDeleteRecord(MemberCtx $m, mixed $r): bool
    {
        return self::isCoordinator($m) || data_get($r, 'createdById') === $m->userId;
    }

    // ---------------- Plataforma ----------------

    /** @param array{platformAreas: list<string>, isPrimarySuperAdmin?: bool} $access */
    public static function hasPlatformArea(array $access, string $area): bool
    {
        return ! empty($access['isPrimarySuperAdmin']) || in_array($area, $access['platformAreas'], true);
    }

    /** @param array{platformAreas: list<string>, isPrimarySuperAdmin?: bool} $access */
    public static function hasFullPlatformAccess(array $access): bool
    {
        foreach (self::PLATFORM_AREAS as $area) {
            if (! self::hasPlatformArea($access, $area)) {
                return false;
            }
        }

        return true;
    }

    /** @param array{platformAreas: list<string>, isPrimarySuperAdmin?: bool}|null $access */
    public static function hasPlatformPermission(?string $role, string $permission, ?array $access = null): bool
    {
        if ($role !== 'SUPER_ADMIN' && $role !== 'SUPPORT') {
            return false;
        }
        if (! in_array($permission, self::PLATFORM_ROLE_PERMISSIONS[$role], true)) {
            return false;
        }
        if ($access === null) {
            return true;
        }

        return match ($permission) {
            'platform.billing.write' => self::hasPlatformArea($access, 'BILLING'),
            'platform.superadmins.manage' => self::hasFullPlatformAccess($access),
            'platform.ops.read', 'platform.ops.write' => self::hasPlatformArea($access, 'OPERATIONS'),
            'platform.impersonate', 'platform.impersonate.readonly', 'platform.tenants.delete' => self::hasPlatformArea($access, 'CLIENTS'),
            default => true,
        };
    }
}
