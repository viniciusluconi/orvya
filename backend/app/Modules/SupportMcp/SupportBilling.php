<?php

namespace App\Modules\SupportMcp;

use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Shared\Money;
use App\Models\AuditLog;
use App\Models\Membership;
use App\Models\PlatformInvoice;
use App\Models\Tenant;
use App\Modules\Subscription\BillingUtil;
use App\Modules\Subscription\InvoicesAdminService;
use App\Modules\Subscription\SubscriptionService;
use App\Modules\Superadmin\TenantsAdminService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Plano, faturas e estornos pelo atendimento, só para administradores do escritório. O que a tela do plano já permite passa
 * pelas rotas do app; o que é da plataforma (estorno, vencimento, teste grátis) usa os serviços do Super Admin, com os limites
 * abaixo. O que passa deles fica para a equipe.
 */
class SupportBilling
{
    public const REFUND_DAYS = 7;

    private const DUPLICATE_REFUND_DAYS = 90;

    private const DAYS_BETWEEN_WITHDRAWALS = 365;

    public const DUE_DATE_DAYS = 5;

    public const TRIAL_DAYS = 7;

    private const CHANGES_PER_HOUR = 20;

    private const REASON = 'Pelo assistente do atendimento: ';

    private const WITHDRAWAL = 'arrependimento';

    private const DUPLICATE = 'duplicidade';

    private const METHOD_LABELS = ['PIX' => 'Pix', 'BOLETO' => 'boleto', 'CREDIT_CARD' => 'cartão de crédito'];

    public function __construct(
        private AppAsPerson $app,
        private InvoicesAdminService $invoices,
        private SubscriptionService $subscriptions,
        private TenantsAdminService $tenants,
        private AuditService $audit,
        private RateLimitService $rate,
    ) {}

    /**
     * @param  array<string, string>  $input
     * @return array<string, mixed>
     */
    public function invoices(SupportPerson $person, array $input): array
    {
        $member = $person->administrator();
        $action = $input['acao'] ?? '';
        if ($action === 'listar_faturas') {
            return ['faturas' => $this->app->call($person, 'GET', 'subscription/invoices')];
        }
        $invoice = $this->invoice($member, $input['fatura_id'] ?? '');
        $this->limitChanges($member);

        return match ($action) {
            'gerar_pix' => ['pix' => $this->app->call($person, 'GET', "subscription/invoices/{$invoice->id}/pix"), 'pagina_da_fatura' => $invoice->invoiceUrl],
            'gerar_boleto' => ['boleto' => $this->app->call($person, 'GET', "subscription/invoices/{$invoice->id}/boleto"), 'pagina_da_fatura' => $invoice->invoiceUrl],
            'enviar_por_email' => $this->sendInvoice($person, $invoice),
            'conferir_pagamento' => ['fatura' => $person->run(fn () => $this->invoices->sync($invoice->id)), 'situacao_do_escritorio' => $this->officeStatus($member)],
            'mudar_vencimento' => $this->changeDueDate($person, $invoice, $input['data'] ?? ''),
            default => throw new SupportToolDenied('Ação desconhecida.'),
        };
    }

    /**
     * @param  array<string, string>  $input
     * @return array<string, mixed>
     */
    public function subscription(SupportPerson $person, array $input): array
    {
        $member = $person->administrator();
        $action = $input['acao'] ?? '';
        if ($action === 'ver_planos') {
            return ['assinatura_atual' => $this->app->call($person, 'GET', 'subscription')['subscription'], 'planos' => $this->app->call($person, 'GET', 'plans')];
        }
        $this->limitChanges($member);

        return match ($action) {
            'mudar_plano' => $this->changePlan($person, $input),
            'cancelar_renovacao' => $this->cancelRenewal($person, $input),
            'desistir_da_contratacao' => $this->abandonCheckout($person, $input),
            'mudar_forma_de_pagamento' => $this->changePaymentMethod($person, $input),
            'desfazer_cancelamento' => $this->done($this->app->call($person, 'POST', 'subscription/undo-cancel')),
            'desistir_da_mudanca_agendada' => $this->done($this->app->call($person, 'DELETE', 'subscription/scheduled-change')),
            'estender_teste' => $this->extendTrial($person),
            'conferir_assinatura' => ['assinatura' => $person->run(fn () => $this->subscriptions->sync($member->tenantId)), 'situacao_do_escritorio' => $this->officeStatus($member)],
            default => throw new SupportToolDenied('Ação desconhecida.'),
        };
    }

    /**
     * @param  array<string, string>  $input
     * @return array<string, mixed>
     */
    public function refund(SupportPerson $person, array $input): array
    {
        $member = $person->administrator();
        $this->limitChanges($member);
        $invoice = $this->invoice($member, $input['fatura_id'] ?? '');
        $kind = $this->refundKind($invoice);
        $action = ['acao' => 'estornar', 'fatura' => $invoice->id, 'tipo' => $kind];
        if (! isset($input['confirmado'])) {
            return Confirmation::ask($person, $action, [
                'fatura' => $invoice->id,
                'valor_estornado' => $this->remaining($invoice),
                'pago_em' => $invoice->paidAt?->toIso8601String(),
                'devolvido_por' => self::METHOD_LABELS[$invoice->billingType],
                'efeito' => $kind === self::DUPLICATE
                    ? 'A cobrança repetida é devolvida e o plano continua como está.'
                    : 'O valor é devolvido e a assinatura é encerrada na hora: as cobranças em aberto são canceladas e o escritório passa a somente leitura. Os dados continuam guardados.',
                'prazo' => $invoice->billingType === 'PIX' ? 'O Pix costuma voltar no mesmo dia.' : 'No cartão, o crédito aparece na fatura conforme o prazo do banco emissor.',
            ]);
        }
        Confirmation::take($person, $action);
        $reason = mb_substr(self::REASON.($input['motivo'] ?? $kind), 0, 500);
        $value = $this->remaining($invoice);
        // A trava da assinatura impede dois estornos ao mesmo tempo; a regra é conferida de novo dentro dela.
        $person->run(fn () => $this->subscriptions->withLock($member->tenantId, function () use ($invoice, $kind, $reason) {
            if ($this->refundKind($invoice->fresh()) !== $kind) {
                throw new SupportToolDenied('A situação da fatura mudou. Gere uma nova prévia.');
            }
            $this->invoices->refund($invoice->id, ['reason' => $reason]);
            $this->audit->log(['action' => 'support.refund', 'entity' => 'PlatformInvoice', 'entityId' => $invoice->id, 'after' => ['kind' => $kind], 'reason' => $reason]);
        }));

        return ['feito' => true, 'valor_estornado' => $value] + ($kind === self::WITHDRAWAL ? $this->endSubscription($person, $member, $reason) : ['plano' => 'continua ativo']);
    }

    /** @return array<string, mixed> */
    private function endSubscription(SupportPerson $person, Membership $member, string $reason): array
    {
        try {
            $person->run(fn () => $this->subscriptions->cancel($member->tenantId, ['when' => 'NOW', 'reason' => $reason]));
        } catch (Throwable $e) {
            Log::error($e);

            return ['plano' => 'O estorno foi feito, mas a assinatura não foi encerrada. Use cancelar_renovacao para impedir novas cobranças.'];
        }

        return ['plano' => 'encerrado, com o escritório em somente leitura'];
    }

    /** Em qual regra a fatura se encaixa; fora delas, o estorno fica para a equipe. */
    private function refundKind(PlatformInvoice $invoice): string
    {
        if (! in_array($invoice->status, ['RECEIVED', 'CONFIRMED'], true) || ! $invoice->paidAt) {
            throw new SupportToolDenied('Só faturas pagas podem ser estornadas. Se a pessoa pagou e a fatura continua em aberto, use cobranca_do_plano com conferir_pagamento.');
        }
        if (! in_array($invoice->billingType, ['PIX', 'CREDIT_CARD'], true)) {
            throw new SupportToolDenied('Esta fatura foi paga por boleto, e o provedor só permite o estorno feito pela equipe.');
        }
        if ($this->isDuplicate($invoice)) {
            return self::DUPLICATE;
        }
        if ($invoice->kind !== 'SUBSCRIPTION' || $invoice->paidAt->lt(Carbon::now()->subDays(self::REFUND_DAYS))) {
            throw new SupportToolDenied('Esta fatura não é uma cobrança repetida e passou dos '.self::REFUND_DAYS.' dias do pagamento, ou não é da assinatura. Fora dessas regras, só a equipe decide um estorno. Ofereça cancelar_renovacao, que mantém o acesso até o fim do período pago.');
        }
        if (BillingUtil::cents($invoice->refundedValue ?? 0) > 0) {
            throw new SupportToolDenied('Esta fatura já teve um estorno parcial. O restante só a equipe decide.');
        }
        $recent = AuditLog::admin()->where('tenantId', $invoice->tenantId)->where('action', 'support.refund')->where('createdAt', '>=', Carbon::now()->subDays(self::DAYS_BETWEEN_WITHDRAWALS))->get();
        if ($recent->contains(static fn (AuditLog $log) => ((array) $log->after)['kind'] === self::WITHDRAWAL)) {
            throw new SupportToolDenied('O escritório já teve um estorno por arrependimento no último ano. Outro só a equipe decide.');
        }

        return self::WITHDRAWAL;
    }

    /** Outra fatura paga, do mesmo tipo, valor e vencimento: a repetida é a que foi paga por último. */
    private function isDuplicate(PlatformInvoice $invoice): bool
    {
        if ($invoice->paidAt->lt(Carbon::now()->subDays(self::DUPLICATE_REFUND_DAYS))) {
            return false;
        }

        return PlatformInvoice::admin()->where('subscriptionId', $invoice->subscriptionId)->where('id', '!=', $invoice->id)->where('kind', $invoice->kind)
            ->where('value', (string) $invoice->value)->where('dueDate', $invoice->dueDate)->whereIn('status', BillingUtil::PAID_STATUSES)
            ->where('paidAt', '<=', $invoice->paidAt)->exists();
    }

    private function remaining(PlatformInvoice $invoice): string
    {
        return Money::formatBRL((BillingUtil::cents($invoice->value) - BillingUtil::cents($invoice->refundedValue ?? 0)) / 100);
    }

    private function invoice(Membership $member, string $id): PlatformInvoice
    {
        $invoice = PlatformInvoice::admin()->where('tenantId', $member->tenantId)->find(SupportTools::id($id));
        if (! $invoice) {
            throw new SupportToolDenied('Fatura não encontrada neste escritório. Veja os ids com listar_faturas.');
        }

        return $invoice;
    }

    /** @return array<string, mixed> */
    private function sendInvoice(SupportPerson $person, PlatformInvoice $invoice): array
    {
        $recipients = $person->run(fn () => $this->invoices->resendPreview($invoice->id))['recipients'];
        $person->run(fn () => $this->invoices->resend($invoice->id));

        return ['feito' => true, 'enviado_para' => $recipients];
    }

    /** @return array<string, mixed> */
    private function changeDueDate(SupportPerson $person, PlatformInvoice $invoice, string $date): array
    {
        $last = Carbon::parse(BillingUtil::todaySP())->addDays(self::DUE_DATE_DAYS)->format('Y-m-d');
        if (! preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $date, $m) || ! checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
            throw new SupportToolDenied('Informe o novo vencimento em AAAA-MM-DD.');
        }
        if ($date > $last) {
            throw new SupportToolDenied('O vencimento pode ir só até '.Carbon::parse($last)->format('d/m/Y').'.');
        }
        $person->run(fn () => $this->subscriptions->withLock($invoice->tenantId, function () use ($invoice, $date) {
            if (AuditLog::admin()->where('action', 'support.invoice.due_date')->where('entityId', $invoice->id)->exists()) {
                throw new SupportToolDenied('O vencimento desta fatura já foi mudado uma vez pelo atendimento.');
            }
            $this->invoices->updateDueDate($invoice->id, $date);
            $this->audit->log(['action' => 'support.invoice.due_date', 'entity' => 'PlatformInvoice', 'entityId' => $invoice->id, 'after' => ['dueDate' => $date]]);
        }));

        return ['feito' => true, 'novo_vencimento' => $date, 'orientacao' => 'O Pix e o boleto gerados antes deixam de valer: gere de novo.'];
    }

    /**
     * @param  array<string, string>  $input
     * @return array<string, mixed>
     */
    private function changePlan(SupportPerson $person, array $input): array
    {
        $change = ['planCode' => $input['plano'] ?? throw new SupportToolDenied('Informe o plano, com o código que aparece em ver_planos.'), 'cycle' => $input['ciclo'] ?? 'MONTHLY'];
        $quote = $this->app->call($person, 'POST', 'subscription/change-plan/preview', [], $change);
        $action = ['acao' => 'mudar_plano', 'previa' => $quote['quoteToken']];
        if (! isset($input['confirmado'])) {
            return Confirmation::ask($person, $action, $quote);
        }
        Confirmation::take($person, $action);

        return $this->done($this->app->call($person, 'POST', 'subscription/change-plan', [], $change + ['quoteToken' => $quote['quoteToken']]));
    }

    /**
     * @param  array<string, string>  $input
     * @return array<string, mixed>
     */
    private function cancelRenewal(SupportPerson $person, array $input): array
    {
        $action = ['acao' => 'cancelar_renovacao'];
        if (! isset($input['confirmado'])) {
            $subscription = $this->app->call($person, 'GET', 'subscription')['subscription'];

            return Confirmation::ask($person, $action, [
                'plano' => $subscription['plan']['name'],
                'acesso_ate' => $subscription['currentPeriodEnd'] ?? 'agora, porque não há período pago em andamento',
                'efeito' => 'Não haverá novas cobranças. Depois dessa data, o escritório fica em somente leitura. O cancelamento pode ser desfeito até lá. Não há estorno do período em andamento.',
            ]);
        }
        Confirmation::take($person, $action);
        $reason = mb_substr($input['motivo'] ?? 'Pedido no atendimento', 0, 100);

        return $this->done($this->app->call($person, 'POST', 'subscription/cancel', [], ['reason' => $reason, 'detail' => 'Pelo assistente do atendimento']));
    }

    /**
     * @param  array<string, string>  $input
     * @return array<string, mixed>
     */
    private function abandonCheckout(SupportPerson $person, array $input): array
    {
        $action = ['acao' => 'desistir_da_contratacao'];
        if (! isset($input['confirmado'])) {
            return Confirmation::ask($person, $action, ['efeito' => 'A contratação que aguarda pagamento e a fatura dela são canceladas. O escritório volta à situação anterior.']);
        }
        Confirmation::take($person, $action);

        return $this->done($this->app->call($person, 'DELETE', 'subscription/checkout'));
    }

    /**
     * @param  array<string, string>  $input
     * @return array<string, mixed>
     */
    private function changePaymentMethod(SupportPerson $person, array $input): array
    {
        $method = $input['forma_de_pagamento'] ?? '';
        if (! isset(self::METHOD_LABELS[$method])) {
            throw new SupportToolDenied('Informe a forma de pagamento: PIX, BOLETO ou CREDIT_CARD.');
        }
        $action = ['acao' => 'mudar_forma_de_pagamento', 'forma' => $method];
        if (! isset($input['confirmado'])) {
            return Confirmation::ask($person, $action, ['nova_forma_de_pagamento' => self::METHOD_LABELS[$method], 'efeito' => 'Vale para as faturas em aberto e para as próximas cobranças do plano.']);
        }
        Confirmation::take($person, $action);

        return $this->done($this->app->call($person, 'POST', 'subscription/billing-type', [], ['billingType' => $method]));
    }

    /** @return array<string, mixed> */
    private function extendTrial(SupportPerson $person): array
    {
        $member = $person->administrator();
        $extended = Cache::lock("support-mcp:trial:{$member->tenantId}", 60)->get(function () use ($person, $member) {
            $tenant = Tenant::admin()->findOrFail($member->tenantId);
            if ($tenant->status !== 'TRIAL' && $tenant->suspendedReason !== 'TRIAL_EXPIRED') {
                throw new SupportToolDenied('O escritório não está em teste grátis.');
            }
            if (AuditLog::admin()->where('tenantId', $member->tenantId)->where('action', 'tenant.trial.extend')->exists()) {
                throw new SupportToolDenied('O teste grátis deste escritório já foi estendido. A saída é contratar um plano em Configurações › Plano de uso.');
            }
            $person->run(fn () => $this->tenants->extendTrial($member->tenantId, ['days' => self::TRIAL_DAYS, 'reason' => self::REASON.'pedido do administrador']));

            return true;
        });
        if (! $extended) {
            throw new SupportToolDenied('A extensão já está sendo feita. Consulte a situação do escritório.');
        }

        return ['feito' => true, 'teste_gratis_ate' => Tenant::admin()->findOrFail($member->tenantId)->trialEndsAt?->toIso8601String()];
    }

    /** @return array<string, mixed> */
    private function done(mixed $result): array
    {
        return ['feito' => true, 'resultado' => $result];
    }

    private function officeStatus(Membership $member): string
    {
        $status = Tenant::admin()->where('id', $member->tenantId)->value('status');

        return SupportTools::OFFICE_STATUS[$status] ?? $status;
    }

    private function limitChanges(Membership $member): void
    {
        $this->rate->hit("support-mcp:billing:{$member->tenantId}", self::CHANGES_PER_HOUR, 3600);
    }
}
