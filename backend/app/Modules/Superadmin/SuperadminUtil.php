<?php

namespace App\Modules\Superadmin;

use App\Models\AuditLog;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Subscription\BillingUtil;
use Illuminate\Support\Carbon;

/** superadmin.util.ts: linhas da auditoria, CSV e ZIP. Os nomes das ações ficam em AuditLabels. */
final class SuperadminUtil
{
    /** @param iterable<AuditLog> $rows @return list<array<string, mixed>> */
    public static function auditItems(iterable $rows): array
    {
        $rows = collect($rows);
        $userIds = $rows->flatMap(static fn ($r) => [$r->actorId, $r->impersonatorId])->filter()->unique()->values()->all();
        $tenantIds = $rows->pluck('tenantId')->filter()->unique()->values()->all();
        $users = User::admin()->whereIn('id', $userIds)->get(['id', 'name', 'email'])->keyBy('id');
        $tenants = Tenant::admin()->whereIn('id', $tenantIds)->get(['id', 'name'])->keyBy('id');
        $user = static fn ($u) => ['id' => $u->id, 'name' => $u->name, 'email' => $u->email];
        $tenant = static fn ($t) => ['id' => $t->id, 'name' => $t->name];

        return $rows->map(static function ($r) use ($users, $tenants, $user, $tenant) {
            $actor = $r->actorId ? $users->get($r->actorId) : null;
            $imp = $r->impersonatorId ? $users->get($r->impersonatorId) : null;
            $t = $r->tenantId ? $tenants->get($r->tenantId) : null;

            return [
                'id' => $r->id,
                'createdAt' => $r->createdAt,
                'actor' => $r->actorId ? ($actor ? $user($actor) : ['id' => $r->actorId, 'name' => '—', 'email' => null]) : null,
                'actorName' => $r->actorId ? ($actor->name ?? '—') : 'Sistema',
                'actorRole' => $r->actorRole,
                'impersonator' => $r->impersonatorId ? ['id' => $r->impersonatorId, 'name' => $imp->name ?? '—'] : null,
                'action' => $r->action,
                'actionLabel' => AuditLabels::of($r->action),
                'summary' => self::summary($r, $r->actorId ? ($actor->name ?? 'Operador') : 'Sistema', $t?->name),
                'entity' => $r->entity,
                'entityId' => $r->entityId,
                'tenant' => $r->tenantId ? ($t ? $tenant($t) : ['id' => $r->tenantId, 'name' => '—']) : null,
                'tenantName' => $t?->name,
                'ip' => $r->ip,
                'reason' => $r->reason,
            ];
        })->values()->all();
    }

    private static function summary(AuditLog $r, string $actor, ?string $tenantName): string
    {
        $before = (array) ($r->before ?? []);
        $after = (array) ($r->after ?? []);
        if (in_array($r->action, ['tenant.plan.change', 'subscription.plan.change'], true)) {
            $to = $after['planCode'] ?? $after['pendingPlan'] ?? null;

            return "$actor alterou o plano".(! empty($before['planCode']) ? " de {$before['planCode']}" : '').($to ? " para $to" : '').($tenantName ? " do escritório $tenantName" : '').(! empty($after['at']) ? ' na próxima renovação' : '').'.';
        }
        $verbs = [
            'tenant.create' => 'cadastrou o escritório', 'tenant.update' => 'atualizou o cadastro', 'tenant.limits.update' => 'alterou a exceção de capacidade', 'tenant.trial.extend' => 'prorrogou a avaliação',
            'subscription.cancel' => ! empty($after['cancelAt']) ? 'agendou o cancelamento da assinatura' : 'cancelou a assinatura', 'subscription.cancel.undo' => 'desfez o cancelamento agendado',
            'setting.update' => 'atualizou a configuração', 'billing.invoice.create' => 'solicitou a emissão de cobrança', 'billing.invoice.resend' => 'colocou o envio da cobrança na fila de e-mail',
        ];

        return isset($verbs[$r->action]) ? "$actor {$verbs[$r->action]}." : AuditLabels::of($r->action);
    }

    // ---------------- CSV (exportados por invoices-admin.service no original)
    private static function csvCell(mixed $v): string
    {
        if ($v === null) {
            return '';
        }
        $s = is_bool($v) ? ($v ? 'true' : 'false') : (string) $v;
        // Mesma neutralização de fórmulas do original (invoices-admin.service: csvCell).
        if (preg_match('/^[=+\-@\t\r\n]/', $s) && ! preg_match('/^[+-]?\d[\d.,]*$/D', $s)) {
            $s = "'".$s;
        }

        return preg_match('/[";\r\n]/', $s) ? '"'.str_replace('"', '""', $s).'"' : $s;
    }

    /** @param list<string> $header @param iterable<array<int, mixed>> $rows */
    public static function toCsv(array $header, iterable $rows): string
    {
        $lines = [implode(';', array_map(self::csvCell(...), $header))];
        foreach ($rows as $row) {
            $lines[] = implode(';', array_map(self::csvCell(...), $row));
        }

        return "\u{FEFF}".implode("\r\n", $lines);
    }

    public static function brDate(mixed $d): string
    {
        return BillingUtil::brDate($d);
    }

    public static function brDateTime(mixed $d): string
    {
        return $d ? Carbon::parse($d)->setTimezone('America/Sao_Paulo')->format('d/m/Y H:i') : '';
    }

    public static function brNum(mixed $v): string
    {
        return $v === null ? '' : str_replace('.', ',', number_format((float) $v, 2, '.', ''));
    }
}
