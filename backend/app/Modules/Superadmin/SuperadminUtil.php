<?php

namespace App\Modules\Superadmin;

use App\Models\AuditLog;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Subscription\BillingUtil;
use Illuminate\Support\Carbon;

/** superadmin.util.ts: rótulos de auditoria, CSV e ZIP. */
final class SuperadminUtil
{
    /** Rótulos das ações de auditoria (ação sem rótulo aparece pela própria chave). */
    public const ACTION_LABEL = [
        'install.complete' => 'Instalação concluída', 'coupon.create' => 'Cupom criado', 'coupon.update' => 'Cupom editado', 'coupon.delete' => 'Cupom excluído',
        'auth.login' => 'Login', 'auth.logout' => 'Logout', 'auth.login.failed' => 'Falha de login',
        'tenant.create' => 'Escritório criado', 'tenant.update' => 'Escritório editado', 'tenant.suspend' => 'Escritório suspenso', 'tenant.reactivate' => 'Escritório reativado',
        'tenant.status.change' => 'Status do escritório alterado', 'tenant.trial.extend' => 'Avaliação prorrogada', 'tenant.trial.expired' => 'Avaliação encerrada',
        'tenant.limits.update' => 'Exceções de capacidade', 'tenant.limits.expire' => 'Exceções de capacidade expirados', 'tenant.plan.change' => 'Plano alterado (Super Admin)',
        'tenant.owner.transfer' => 'Titularidade transferida', 'tenant.sessions.revoke' => 'Sessões revogadas', 'tenant.delete' => 'Escritório excluído', 'tenant.restore' => 'Escritório restaurado',
        'tenant.purge' => 'Escritório purgado', 'tenant.impersonate.start' => 'Atendimento iniciado', 'tenant.impersonate.stop' => 'Atendimento encerrado',
        'tenant.member.add' => 'Usuário adicionado ao escritório', 'tenant.member.update' => 'Vínculo alterado',
        'export.request' => 'Exportação solicitada', 'export.done' => 'Exportação concluída', 'export.download' => 'Exportação baixada',
        'user.update' => 'Usuário editado', 'user.deactivate' => 'Usuário desativado', 'user.reactivate' => 'Usuário reativado', 'user.unlock' => 'Usuário desbloqueado',
        'user.sessions.revoke' => 'Sessões do usuário revogadas', 'user.password_reset.send' => 'Redefinição de senha enviada', 'user.password_reset.link' => 'Link de redefinição gerado',
        'user.devices.test' => 'Notificação de teste enviada aos aparelhos', 'user.device.remove' => 'Aparelho removido do push',
        'superadmin.grant' => 'Papel de plataforma concedido', 'superadmin.update' => 'Papel de plataforma alterado', 'superadmin.revoke' => 'Papel de plataforma removido',
        'superadmin.cli.grant' => 'CLI do servidor ligada', 'superadmin.cli.revoke' => 'CLI do servidor desligada',
        'cli.opened' => 'Entrada como root na CLI', 'cli.denied' => 'Senha do root errada na CLI', 'cli.blocked' => 'CLI fechada por 15 minutos (senha do root errada demais)',
        'cli.closed' => 'Terminais da CLI encerrados', 'cli.expired' => 'Terminais da CLI encerrados pelo servidor',
        'plan.create' => 'Plano criado', 'plan.update' => 'Plano editado', 'plan.delete' => 'Plano excluído', 'plan.archive' => 'Plano arquivado', 'plan.reorder' => 'Planos reordenados',
        'subscription.checkout' => 'Assinatura contratada', 'subscription.plan.change' => 'Plano alterado', 'subscription.cancel' => 'Assinatura cancelada', 'subscription.cancel.undo' => 'Cancelamento desfeito',
        'billing.invoice.paid' => 'Fatura paga', 'billing.invoice.overdue' => 'Fatura vencida', 'billing.invoice.cancel' => 'Fatura cancelada', 'billing.invoice.refund' => 'Fatura estornada', 'billing.invoice.charge_replaced' => 'Fatura paga por outra cobrança',
        'billing.invoice.receive_in_cash' => 'Fatura recebida em dinheiro', 'billing.invoice.simulate' => 'Pagamento simulado', 'billing.dunning.stage' => 'Etapa da cobrança automática', 'billing.dunning.pause' => 'Cobrança automática pausada',
        'setting.update' => 'Configuração alterada', 'notice.create' => 'Aviso criado', 'notice.update' => 'Aviso alterado', 'notice.delete' => 'Aviso excluído', 'integration.update' => 'Integração alterada',
        'news.create' => 'Notícia criada', 'news.update' => 'Notícia alterada', 'news.delete' => 'Notícia excluída',
        'featureflag.create' => 'Feature flag criada', 'featureflag.update' => 'Feature flag alterada', 'featureflag.override' => 'Override de feature flag', 'featureflag.delete' => 'Feature flag excluída',
        'system.job.run' => 'Tarefa executada manualmente', 'system.mail.retry' => 'E-mail reenviado',
        'database.connection.create' => 'Conexão de banco cadastrada', 'database.connection.update' => 'Conexão de banco atualizada', 'database.connection.delete' => 'Cadastro de conexão removido',
        'database.credentials.remove' => 'Credenciais de banco removidas do cadastro', 'database.connection.test' => 'Conexão de banco testada', 'database.transfer.request' => 'Transferência de banco solicitada',
        'database.transfer.activate' => 'Nova conexão de banco aprovada', 'database.transfer.complete' => 'Troca de banco concluída', 'database.transfer.failed' => 'Transferência de banco não concluída',
        'database.transfer.recover' => 'Transferência de banco interrompida com origem preservada', 'database.sessions.reset' => 'Sessões renovadas após a transferência de banco',
    ];

    public static function actionLabel(string $action): string
    {
        return self::ACTION_LABEL[$action] ?? $action;
    }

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
                'actionLabel' => self::actionLabel($r->action),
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

        return isset($verbs[$r->action]) ? "$actor {$verbs[$r->action]}." : self::actionLabel($r->action);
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
