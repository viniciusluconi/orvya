<?php

namespace App\Modules\Subscription;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\SessionService;
use App\Models\Membership;
use App\Models\Session;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Ponto único que altera Tenant.status (doc 05 §5.2): valida a tabela, grava AuditLog `tenant.status.change`
 * e aplica efeitos (revogação de sessões de não-admins ao suspender/cancelar).
 */
class TenantLifecycleService
{
    /** Transições válidas de Tenant.status (doc 05 §5.1–5.2). */
    public const TENANT_TRANSITIONS = [
        'TRIAL' => ['ACTIVE', 'SUSPENDED', 'CANCELED'],
        'ACTIVE' => ['PAST_DUE', 'SUSPENDED', 'CANCELED'],
        'PAST_DUE' => ['ACTIVE', 'SUSPENDED', 'CANCELED'],
        'SUSPENDED' => ['ACTIVE', 'TRIAL', 'CANCELED'],
        'CANCELED' => ['ACTIVE'],
    ];

    public function __construct(
        private AuditService $audit,
        private MailService $mail,
    ) {}

    public function canTransition(string $from, string $to): bool
    {
        return $from === $to || in_array($to, self::TENANT_TRANSITIONS[$from] ?? [], true);
    }

    /**
     * Sempre na conexão administrativa: dentro de `Db::adminTx` participa da transação de quem chama (o `tx` do original);
     * fora dela abre a própria.
     *
     * @param  array{reason?: ?string, suspendedReason?: ?string, strict?: bool}  $opts
     */
    public function transition(string $tenantId, string $to, string $cause, array $opts = []): Tenant
    {
        return Db::adminTx(function () use ($tenantId, $to, $cause, $opts) {
            $t = Tenant::admin()->find($tenantId);
            if (! $t) {
                throw Errors::notFound('Escritório não encontrado.', 'TENANT_NOT_FOUND');
            }
            if ($t->status === $to) {
                return $t;
            }
            $from = $t->status;
            if (! $this->canTransition($from, $to)) {
                if (($opts['strict'] ?? null) === false) {
                    return $t;
                }
                throw Errors::conflict('INVALID_TENANT_STATE', "Transição inválida: $from → $to.", ['from' => $from, 'to' => $to]);
            }
            $data = ['status' => $to];
            if ($to === 'SUSPENDED') {
                $data += ['suspendedAt' => Carbon::now(), 'suspendedReason' => ($opts['suspendedReason'] ?? null) ?? $cause];
            }
            if ($to === 'ACTIVE' || $to === 'TRIAL') {
                $data += ['suspendedAt' => null, 'suspendedReason' => null];
            }
            if ($to === 'CANCELED') {
                $data += ['canceledAt' => Carbon::now()];
            }
            if ($to === 'ACTIVE' && $from === 'CANCELED') {
                $data['canceledAt'] = null;
            }
            if ($to === 'SUSPENDED' || $to === 'CANCELED') {
                $nonAdmins = Membership::admin()->where('tenantId', $tenantId)->where('isAdmin', false)->pluck('userId')->all();
                if ($nonAdmins !== []) {
                    SessionService::revokeSessions(Session::admin()->where('tenantId', $tenantId)->whereIn('userId', $nonAdmins)->whereNull('revokedAt')->whereNull('impersonatedBy'));
                }
            }
            $t->update($data);
            $this->audit->log([
                'action' => 'tenant.status.change', 'entity' => 'Tenant', 'entityId' => $tenantId, 'tenantId' => $tenantId,
                'before' => ['status' => $from], 'after' => ['status' => $to, 'cause' => $cause, 'suspendedReason' => $opts['suspendedReason'] ?? null], 'reason' => $opts['reason'] ?? null,
            ]);

            return $t;
        });
    }

    /**
     * E-mails do titular + administradores ativos do escritório; com `$allAdmins` falso, só o do titular, se ele ainda
     * tem acesso.
     *
     * @return list<string>
     */
    public function adminEmails(string $tenantId, bool $allAdmins = true): array
    {
        $ownerId = Tenant::admin()->where('id', $tenantId)->value('ownerUserId');
        $members = Membership::admin()->with('user:id,email,isActive')->where('tenantId', $tenantId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->where(static function ($w) use ($ownerId) {
                $w->where('isAdmin', true);
                if ($ownerId) {
                    $w->orWhere('userId', $ownerId);
                }
            })->get();
        if (! $allAdmins) {
            $owner = $members->filter(static fn ($m) => $m->userId === $ownerId && $m->user?->isActive);
            $members = $owner->isEmpty() ? $members : $owner;
        }
        $emails = [];
        foreach ($members as $m) {
            if ($m->user && $m->user->isActive) {
                $emails[] = $m->user->email;
            }
        }

        return array_values(array_unique($emails));
    }

    /** @param array<string, mixed> $msg */
    private function notifyMail(array $msg, ?NotificationTransaction $delivery = null): void
    {
        if (! $delivery) {
            $this->mail->send($msg);

            return;
        }
        $key = json_encode([$delivery->idempotencyKey, $msg['tenantId'] ?? null, $msg['template'] ?? null, mb_strtolower($msg['to'], 'UTF-8')], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $out = $this->mail->persist($msg, 'admin', $key);
        $delivery->afterCommit->append(fn () => $this->mail->enqueuePersisted($out));
    }

    /**
     * @param  array{label: string, url: string}|null  $cta
     * @param  bool  $officeLine  acrescenta o nome do escritório no fim do texto; `false` quando o corpo já o traz
     */
    public function notifyTenantAdmins(string $tenantId, string $template, string $subject, string $title, string $bodyHtml, ?array $cta = null, ?NotificationTransaction $delivery = null, bool $officeLine = true, bool $allAdmins = true): void
    {
        try {
            $name = $officeLine ? Tenant::admin()->where('id', $tenantId)->value('name') : null;
            $content = $bodyHtml.($name !== null ? '<p>Escritório: <strong>'.MailTemplates::escapeHtml($name).'</strong>.</p>' : '');
            foreach ($this->adminEmails($tenantId, $allAdmins) as $to) {
                $this->notifyMail([
                    'to' => $to, 'subject' => $subject, 'template' => $template, 'tenantId' => $tenantId,
                    'html' => MailTemplates::mailTemplate($template, $title, $content, $cta ?? ['label' => 'Consultar assinatura', 'url' => $this->planUrl()]),
                ], $delivery);
            }
        } catch (Throwable $e) {
            if ($delivery) {
                throw $e; // Falha da outbox deve reverter também a transição financeira.
            }
            Log::warning("Falha ao enviar e-mail $template: ".$e->getMessage());
        }
    }

    public function notifyBillingCustomer(string $tenantId, string $email, string $invoiceUrl, NotificationTransaction $delivery): void
    {
        $name = Tenant::admin()->where('id', $tenantId)->value('name');
        $recipients = array_values(array_unique([$email, ...$this->adminEmails($tenantId)]));
        foreach ($recipients as $to) {
            $this->notifyMail([
                'to' => $to, 'tenantId' => $tenantId, 'template' => 'admin-checkout', 'subject' => 'Cobrança da assinatura disponível — Orvya',
                'html' => MailTemplates::mailTemplate(
                    'admin-checkout', 'Ative sua assinatura',
                    '<p>A cobrança da assinatura solicitada para o escritório <strong>'.MailTemplates::escapeHtml($name ?? 'cadastrado').'</strong> está disponível.</p><p>Confira o plano, o valor, o vencimento e o favorecido na página de pagamento antes de confirmar. A ativação depende da confirmação do pagamento pelo provedor.</p><p>Se não reconhece esta contratação, entre em contato com o suporte antes de pagar.</p>',
                    ['label' => 'Consultar cobrança', 'url' => $invoiceUrl],
                ),
            ], $delivery);
        }
    }

    /** E-mail para todos os Super Admins ativos (doc 05 §2.3 R4, §6.2). */
    public function notifySuperAdmins(string $template, string $subject, string $title, string $bodyHtml, ?NotificationTransaction $delivery = null, ?string $exceptUserId = null): void
    {
        try {
            $emails = User::admin()->where('platformRole', 'SUPER_ADMIN')->where('isActive', true)->when($exceptUserId, static fn ($q) => $q->where('id', '!=', $exceptUserId))->pluck('email')->all();
            foreach ($emails as $to) {
                $this->notifyMail([
                    'to' => $to, 'subject' => $subject, 'template' => $template,
                    'html' => MailTemplates::mailTemplate($template, $title, $bodyHtml, ['label' => 'Abrir painel', 'url' => config('orvya.app_url').'/superadmin']),
                ], $delivery);
            }
        } catch (Throwable $e) {
            if ($delivery) {
                throw $e;
            }
            Log::warning('Falha ao notificar Super Admins: '.$e->getMessage());
        }
    }

    public function planUrl(): string
    {
        return config('orvya.app_url').'/app/plan';
    }

    public function esc(string $value): string
    {
        return MailTemplates::escapeHtml($value);
    }
}
