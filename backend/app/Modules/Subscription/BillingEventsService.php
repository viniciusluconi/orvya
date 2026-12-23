<?php

namespace App\Modules\Subscription;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Services\MailTemplates;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\ReconciliationItem;
use App\Models\ReconciliationRun;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasService;
use App\Modules\Marketing\MarketingEvents;
use App\Modules\Subscription\BillingUtil as B;
use ArrayObject;
use Illuminate\Support\Carbon;

/** Processador dos eventos do escopo PLATAFORMA (doc 06 §A.6.3), registrado no pipeline único de webhooks. */
class BillingEventsService
{
    public function __construct(
        private SubscriptionService $subs,
        private TenantLifecycleService $lifecycle,
        private AuditService $audit,
        private DunningService $dunning,
    ) {}

    /** Evento → status alvo da PlatformInvoice (doc 06 §A.4.2, §A.6.3). `null` = sem mudança de status. */
    private static function targetStatus(string $event, array $p, ?PlatformInvoice $inv): ?string
    {
        $status = $p['status'] ?? null;

        return match ($event) {
            'PAYMENT_CREATED' => $inv ? null : 'PENDING',
            'PAYMENT_CONFIRMED', 'PAYMENT_APPROVED_BY_RISK_ANALYSIS' => 'CONFIRMED',
            'PAYMENT_RECEIVED' => $status === 'RECEIVED_IN_CASH' ? 'RECEIVED_IN_CASH' : 'RECEIVED',
            'PAYMENT_OVERDUE' => 'OVERDUE',
            'PAYMENT_DELETED' => 'CANCELED',
            'PAYMENT_RESTORED' => Js::truthy($status) && $status !== 'DELETED' ? $status : 'PENDING',
            'PAYMENT_REFUNDED' => 'REFUNDED',
            'PAYMENT_REFUND_IN_PROGRESS' => 'REFUND_IN_PROGRESS',
            'PAYMENT_REFUND_DENIED' => $status,
            'PAYMENT_RECEIVED_IN_CASH_UNDONE', 'PAYMENT_REPROVED_BY_RISK_ANALYSIS', 'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED' => strcmp((string) ($p['dueDate'] ?? B::isoOf($inv?->dueDate)), B::todaySP()) < 0 ? 'OVERDUE' : 'PENDING',
            'PAYMENT_CHARGEBACK_REQUESTED' => 'CHARGEBACK_REQUESTED',
            'PAYMENT_CHARGEBACK_DISPUTE' => 'CHARGEBACK_DISPUTE',
            'PAYMENT_AWAITING_CHARGEBACK_REVERSAL' => 'AWAITING_CHARGEBACK_REVERSAL',
            'PAYMENT_AWAITING_RISK_ANALYSIS' => 'AWAITING_RISK_ANALYSIS',
            default => null,
        };
    }

    public function handle(WebhookEvent $evt): string
    {
        return Ctx::asSystem(fn () => $this->dispatch($evt));
    }

    private function dispatch(WebhookEvent $evt): string
    {
        $payload = is_array($evt->payload) ? $evt->payload : [];
        // Evento fora da lista assinada no webhook da plataforma: ignorado antes de qualquer efeito (nem a fatura é criada).
        if (! in_array($evt->eventType, AsaasService::PLATFORM_WEBHOOK_EVENTS, true)) {
            return 'IGNORED';
        }
        // Sem id textual, `where('asaasPaymentId', null)` vira `IS NULL` e alcançaria a fatura (ou a assinatura) de outro escritório.
        if (is_array($payload['payment'] ?? null) && Js::truthy($payload['payment'])) {
            return self::hasId($payload['payment']) ? $this->handlePayment($evt, $payload['payment']) : 'IGNORED';
        }
        if (is_array($payload['subscription'] ?? null) && Js::truthy($payload['subscription'])) {
            return self::hasId($payload['subscription']) ? $this->handleSubscription($evt, $payload['subscription']) : 'IGNORED';
        }

        return 'IGNORED';
    }

    /** @param array<string, mixed> $object cobrança ou assinatura do evento */
    private static function hasId(array $object): bool
    {
        return is_string($object['id'] ?? null) && $object['id'] !== '';
    }

    private function findSubscription(array $p, ?PlatformInvoice $inv): ?Subscription
    {
        if ($inv) {
            return Subscription::admin()->find($inv->subscriptionId);
        }
        if (Js::truthy($p['subscription'] ?? null)) {
            $s = Subscription::admin()->where('asaasSubscriptionId', $p['subscription'])->first();
            if ($s) {
                return $s;
            }
        }
        $ref = (string) ($p['externalReference'] ?? '');

        return str_starts_with($ref, 'sub:') ? Subscription::admin()->find(substr($ref, 4)) : null;
    }

    private function handlePayment(WebhookEvent $evt, array $p): string
    {
        $afterCommit = new ArrayObject;
        $paidNow = $this->paidNow($evt, $p);
        $result = Db::adminTx(function () use ($evt, $p, $afterCommit, $paidNow) {
            // Eventos distintos de um mesmo pagamento compartilham o estado; a trava cobre também a criação da fatura.
            Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["asaas:platform:payment:{$p['id']}"]);

            return $this->applyPayment($evt, $p, $afterCommit, $paidNow);
        });
        foreach ($afterCommit as $notify) {
            $notify();
        }

        return $result;
    }

    /**
     * Confere no provedor se a cobrança está paga agora, nos dois casos em que o evento sozinho não basta: recebimento de
     * uma fatura em disputa (contestação ganha ou aviso antigo?) e contestação ou estorno em andamento mais antigo que o
     * último evento de uma fatura paga (já resolvido ou só fora de ordem?). Se a consulta falhar, o evento fica para a
     * próxima tentativa.
     */
    private function paidNow(WebhookEvent $evt, array $p): bool
    {
        $inv = PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->first();
        $won = in_array($inv?->status, B::DISPUTED_STATUSES, true) && in_array($evt->eventType, ['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'], true);
        $late = B::isPaid($inv?->status) && $inv->lastEventAt && ($evt->eventCreatedAt ?? $evt->receivedAt)->lt($inv->lastEventAt)
            && self::reopens(self::targetStatus($evt->eventType, $p, $inv));

        return ($won || $late) && B::isPaid(B::mapRemoteStatus(B::arr(app(AsaasService::class)->platform($p['id'])->getPayment($p['id']))['status'] ?? null));
    }

    /** Situação que tira a fatura de paga e que ainda pode voltar atrás: contestação ou estorno em andamento. */
    private static function reopens(?string $target): bool
    {
        return $target === 'REFUND_IN_PROGRESS' || in_array($target, B::DISPUTED_STATUSES, true);
    }

    private static function lastEventAt(PlatformInvoice $invoice, Carbon $evtAt): Carbon
    {
        return ! $invoice->lastEventAt || $evtAt->gt($invoice->lastEventAt) ? $evtAt : $invoice->lastEventAt;
    }

    private function applyPayment(WebhookEvent $evt, array $p, ArrayObject $afterCommit, bool $paidNow): string
    {
        $event = $evt->eventType;
        $ref = (string) ($p['externalReference'] ?? '');
        $inv = PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->first()
            ?? (str_starts_with($ref, 'inv:') ? PlatformInvoice::admin()->find(substr($ref, 4)) : null);
        if ($inv) {
            Db::admin()->select('SELECT id FROM "PlatformInvoice" WHERE id = ? FOR UPDATE', [$inv->id]);
            $inv = PlatformInvoice::admin()->findOrFail($inv->id);
            // Outra cobrança da mesma fatura (emissão repetida ou substituída) não muda a que vale. O dinheiro que entrou por ela conta.
            if (Js::truthy($inv->asaasPaymentId) && $inv->asaasPaymentId !== $p['id'] && ! in_array($event, ['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'], true)) {
                return 'IGNORED';
            }
        }
        $sub = $this->findSubscription($p, $inv);
        if (! $sub) {
            return 'IGNORED';
        }
        if (Js::truthy($p['customer'] ?? null) && Js::truthy($sub->asaasCustomerId) && $p['customer'] !== $sub->asaasCustomerId) {
            return 'IGNORED';
        }
        Db::admin()->select('SELECT id FROM "Subscription" WHERE id = ? FOR UPDATE', [$sub->id]);
        $tenantId = $sub->tenantId;
        $delivery = new NotificationTransaction($afterCommit, json_encode(['PLATFORM', $tenantId, $evt->id]));
        $isNew = ! $inv;
        if (! $inv) {
            $plan = Plan::admin()->find($sub->planId);
            $inv = $this->subs->upsertInvoiceFromPayment($sub, $p, str_starts_with($ref, 'inv:') ? 'MANUAL' : 'SUBSCRIPTION', $plan ? "Orvya — Plano {$plan->name} (".($sub->cycle === 'YEARLY' ? 'anual' : 'mensal').')' : null);
        }
        $invoice = $inv;
        $evtAt = $evt->eventCreatedAt ?? $evt->receivedAt;

        if ($event === 'PAYMENT_BANK_SLIP_VIEWED' || $event === 'PAYMENT_CHECKOUT_VIEWED') {
            if (! $invoice->viewedAt) {
                $invoice->update(['viewedAt' => $evtAt]);
            }

            return 'PROCESSED';
        }
        if ($event === 'PAYMENT_UPDATED' || ($event === 'PAYMENT_CREATED' && ! $isNew)) {
            if (! B::isPaid($invoice->status)) {
                $before = $invoice->dueDate;
                $updated = $this->subs->upsertInvoiceFromPayment($sub, $p);
                // Vencimento prorrogado: a fatura volta a "Em aberto". O provedor só avisa a alteração, sem outro evento de situação.
                if ($updated->status === 'OVERDUE' && ($p['status'] ?? null) === 'PENDING' && $updated->dueDate->gte(B::dateOf(B::todaySP()))) {
                    $updated->update(['status' => 'PENDING']);
                }
                if ($updated->status === 'PENDING') {
                    $this->reviewDelinquency($sub->id, $before);
                }
            }
            // A avulsa e a proporcional já estão gravadas quando a criação chega. A primeira da contratação segue sem e-mail: a
            // pessoa está na tela de pagamento.
            if ($isNew || ($event === 'PAYMENT_CREATED' && $invoice->kind !== 'SUBSCRIPTION')) {
                $this->maybeInvoiceEmail($invoice->fresh(), $tenantId, $afterCommit);
            }

            return 'PROCESSED';
        }

        $target = self::targetStatus($event, $p, $isNew ? null : $invoice);
        if ($event === 'PAYMENT_CREATED') {
            $this->maybeInvoiceEmail($invoice, $tenantId, $afterCommit);

            return 'PROCESSED';
        }
        if ($event === 'PAYMENT_PARTIALLY_REFUNDED') {
            $refundedCents = B::cents($p['refundedValue'] ?? 0);
            // O evento de estorno parcial traz o acumulado (A.4.2).
            if ($refundedCents < B::cents($invoice->refundedValue ?? 0)) {
                return 'IGNORED_STALE';
            }
            $invoice->update(['refundedValue' => Money::fromCents($refundedCents), 'lastEventAt' => self::lastEventAt($invoice, $evtAt)]);
            $this->audit->log(['action' => 'billing.invoice.partially_refunded', 'entity' => 'PlatformInvoice', 'entityId' => $invoice->id, 'tenantId' => $tenantId, 'after' => ['refundedValue' => $p['refundedValue'] ?? null]]);
            $this->lifecycle->notifySuperAdmins('invoice-refund', 'Estorno parcial registrado — Orvya', 'Estorno parcial registrado', '<p>O provedor de pagamentos informou um estorno parcial para a fatura <strong>'.$this->lifecycle->esc($invoice->id).'</strong>.</p><p>Valor acumulado do estorno: <strong>'.$this->subs->brl($p['refundedValue'] ?? 0).'</strong>. Confira a conciliação e os registros da cobrança no painel.</p>', $delivery);

            return 'PROCESSED';
        }
        if (! Js::truthy($target)) {
            return 'IGNORED';
        }
        if (! array_key_exists($target, B::PRECEDENCE) && $target !== 'CANCELED' && $target !== 'PENDING') {
            $invoice->update(['asaasRawStatus' => $p['status'] ?? null]);

            return 'IGNORED';
        }

        // Guarda de ordem (doc 06 §A.6.4).
        $cur = $invoice->status;
        $disputeWon = $paidNow && B::isPaid($target) && in_array($cur, B::DISPUTED_STATUSES, true);
        $reset = $disputeWon || in_array($event, ['PAYMENT_RESTORED', 'PAYMENT_REFUND_DENIED', 'PAYMENT_RECEIVED_IN_CASH_UNDONE', 'PAYMENT_REPROVED_BY_RISK_ANALYSIS', 'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED'], true);
        $precTarget = B::PRECEDENCE[$target] ?? 0;
        $precCur = B::PRECEDENCE[$cur] ?? 0;
        // A exclusão vale para a cobrança em aberto (pendente, vencida ou em análise) e é obsoleta depois de paga, estornada
        // ou contestada. CANCELED não entra na precedência: por ela (0 < 1), a fatura vencida nunca era cancelada.
        $stale = (! $disputeWon && $invoice->lastEventAt && $evtAt->lt($invoice->lastEventAt) && $target !== 'CANCELED' && $precTarget <= $precCur && $event !== 'PAYMENT_RECEIVED_IN_CASH_UNDONE')
            || ($paidNow && B::isPaid($cur) && self::reopens($target))
            || ($target === 'CANCELED' && ! B::isOpen($cur) && $cur !== 'CANCELED')
            || (! $reset && $target !== 'CANCELED' && $precTarget < $precCur)
            || ($cur === 'CANCELED' && in_array($target, ['PENDING', 'OVERDUE', 'AWAITING_RISK_ANALYSIS'], true) && $event !== 'PAYMENT_RESTORED');
        if ($stale) {
            return 'IGNORED_STALE';
        }
        // A recusa do cartão deixa a fatura em aberto ou vencida como estava, e mesmo assim tem motivo e aviso próprios.
        $refused = in_array($event, ['PAYMENT_REPROVED_BY_RISK_ANALYSIS', 'PAYMENT_CREDIT_CARD_CAPTURE_REFUSED'], true);
        if ($cur === $target && ! $isNew && $event !== 'PAYMENT_REFUNDED' && ! $refused) {
            // Uma fatura já paga ainda pode ter assinatura inconsistente: reconciliar o direito de acesso não reenfileira recibos.
            if (B::isPaid($target)) {
                $this->reconcilePaidAccess($invoice, $p);
                $this->reviewDelinquency($sub->id, $invoice->dueDate, paid: true);
            } elseif ($target === 'CANCELED') {
                $this->reviewDelinquency($sub->id, $invoice->dueDate);
            }
            $invoice->update(['lastEventAt' => self::lastEventAt($invoice, $evtAt)]);

            return 'PROCESSED';
        }

        $paidAt = $p['clientPaymentDate'] ?? $p['paymentDate'] ?? $p['confirmedDate'] ?? null;
        $data = ['status' => $target, 'asaasRawStatus' => $p['status'] ?? null, 'lastEventAt' => self::lastEventAt($invoice, $evtAt)];
        if (B::isPaid($target)) {
            $data += [
                'paidAt' => Js::truthy($paidAt) ? B::dateOf(substr((string) $paidAt, 0, 10)) : ($invoice->paidAt ?? Carbon::now()),
                'billingType' => $p['billingType'] ?? $invoice->billingType,
                'netValue' => isset($p['netValue']) ? B::fixed2($p['netValue']) : $invoice->netValue,
                'failureReason' => null,
            ];
        }
        if ($target === 'CANCELED') {
            $data['canceledAt'] = Carbon::now();
        }
        if ($target === 'REFUNDED') {
            $data['refundedValue'] = B::fixed2($p['refundedValue'] ?? $p['value'] ?? $invoice->value);
        }
        if ($event === 'PAYMENT_RECEIVED_IN_CASH_UNDONE') {
            $data += ['paidAt' => null, 'receivedInCashById' => null, 'receivedValue' => null];
        }
        if ($refused) {
            $data['failureReason'] = $event === 'PAYMENT_REPROVED_BY_RISK_ANALYSIS' ? 'Pagamento reprovado na análise de risco.' : 'Captura do cartão recusada.';
        }

        $updated = PlatformInvoice::admin()->findOrFail($invoice->id);
        $updated->update($data);
        if ($event === 'PAYMENT_RECEIVED_IN_CASH_UNDONE') {
            $this->withdrawPeriod($updated, $p);
        }
        $s = Subscription::admin()->findOrFail($sub->id);
        $tenant = Tenant::admin()->findOrFail($tenantId);

        if (B::isPaid($target)) {
            $this->reconcilePaidAccess($updated, $p);
            $this->reviewDelinquency($sub->id, $invoice->dueDate, paid: true);
            $this->audit->log(['action' => 'billing.invoice.paid', 'entity' => 'PlatformInvoice', 'entityId' => $updated->id, 'tenantId' => $tenantId, 'before' => ['status' => $cur], 'after' => ['status' => $target, 'paidAt' => $updated->paidAt, 'value' => (string) $updated->value]]);
        } elseif ($target === 'OVERDUE' && $cur !== 'OVERDUE') {
            if (! $s->isComplimentary && in_array($s->status, ['ACTIVE', 'PAST_DUE'], true)) {
                $s->update(['status' => 'PAST_DUE', 'pastDueSince' => $s->pastDueSince ?? Carbon::now()]);
            }
            if (! $s->isComplimentary && $tenant->status === 'ACTIVE') {
                $this->lifecycle->transition($tenantId, 'PAST_DUE', 'PAYMENT_OVERDUE');
            }
            $this->audit->log(['action' => 'billing.invoice.overdue', 'entity' => 'PlatformInvoice', 'entityId' => $updated->id, 'tenantId' => $tenantId, 'before' => ['status' => $cur], 'after' => ['status' => $target]]);
        } else {
            if ($target === 'CANCELED') {
                $this->reviewDelinquency($sub->id, $invoice->dueDate);
            }
            $this->audit->log(['action' => 'billing.invoice.'.strtolower($target), 'entity' => 'PlatformInvoice', 'entityId' => $updated->id, 'tenantId' => $tenantId, 'before' => ['status' => $cur], 'after' => ['status' => $target]]);
        }

        // Estorno negado, contestação ganha ou cobrança restaurada devolvem a fatura a paga: o pagamento já foi avisado e contado.
        if (B::isPaid($target) && ! B::isPaid($cur) && ! $invoice->paidAt) {
            // Funil de aquisição (depois do commit): primeiro pagamento quando nenhuma outra fatura do escritório está paga.
            $first = ! PlatformInvoice::admin()->where('tenantId', $tenantId)->where('id', '!=', $updated->id)->whereIn('status', B::PAID_STATUSES)->exists();
            $paidValue = (string) ($updated->receivedValue ?? (Js::truthy($updated->value) ? $updated->value : ($updated->netValue ?? '0')));
            MarketingEvents::invoicePaid($tenantId, $updated->id, (int) round(((float) $paidValue) * 100), $updated->paidAt ?? Carbon::now(), $first, (string) $updated->kind);
            // Recebimento em dinheiro: só avisa se a pessoa pediu ao registrar, e com o valor recebido, que pode não ser o da fatura.
            if (($p['notifyCustomer'] ?? true) !== false) {
                $inCash = $target === 'RECEIVED_IN_CASH';
                $this->lifecycle->notifyTenantAdmins($tenantId, 'invoice-paid', 'Pagamento confirmado — Orvya', 'Pagamento confirmado', '<p>O pagamento de <strong>'.$this->subs->brl($updated->receivedValue ?? $updated->value).'</strong> referente à assinatura do escritório foi '.($inCash ? 'registrado pela equipe do Orvya' : 'confirmado pelo provedor').'.</p><p>Você pode conferir a situação da fatura e da assinatura na gestão do plano. Se não reconhecer este pagamento, fale com o suporte.</p>', null, $delivery);
            }
        } elseif ($target === 'REFUNDED' || str_starts_with($target, 'CHARGEBACK') || $target === 'AWAITING_CHARGEBACK_REVERSAL') {
            $this->lifecycle->notifySuperAdmins('invoice-alert', 'Fatura '.($target === 'REFUNDED' ? 'estornada' : 'com contestação de pagamento').' — Orvya', 'Confira a situação de uma fatura', '<p>O provedor informou '.($target === 'REFUNDED' ? 'um estorno' : 'uma atualização de contestação de pagamento').' para a fatura <strong>'.$this->lifecycle->esc($invoice->id).'</strong>, no valor de <strong>'.$this->subs->brl((string) $invoice->value).'</strong>.</p><p>Confira a situação atual, os registros do evento e as providências disponíveis no painel administrativo.</p>', $delivery);
        } elseif ($refused) {
            $this->lifecycle->notifyTenantAdmins($tenantId, 'invoice-failed', 'Pagamento não aprovado — Orvya', 'Não foi possível confirmar o pagamento', '<p>O provedor não aprovou a tentativa de pagamento da assinatura.</p><p>Confira a situação da fatura e as formas de pagamento disponíveis. Se necessário, consulte a instituição responsável pelo meio de pagamento ou fale com o suporte.</p><p>Não envie dados completos de cartão ou senhas por e-mail.</p>', Js::truthy($invoice->invoiceUrl) ? ['label' => 'Consultar fatura', 'url' => $invoice->invoiceUrl] : null, $delivery);
        }

        return 'PROCESSED';
    }

    /**
     * Data da recorrência que a fatura paga. Prorrogar o vencimento muda só aquela cobrança: a seguinte continua na data
     * original, e é dela que sai o período. `originalDueDate` do provedor cobre a prorrogação que o Orvya não registrou.
     */
    private static function recurrenceDate(PlatformInvoice $invoice, array $p): Carbon
    {
        $remote = $p['originalDueDate'] ?? null;

        return $invoice->originalDueDate ?? (is_string($remote) && preg_match('/^\d{4}-\d{2}-\d{2}$/D', $remote) ? B::dateOf($remote) : $invoice->dueDate);
    }

    /** Reutilizada por eventos novos e por reconciliações de pagamentos já registrados. */
    private function reconcilePaidAccess(PlatformInvoice $invoice, array $p): void
    {
        $s = Subscription::admin()->findOrFail($invoice->subscriptionId);
        $tenantId = $s->tenantId;
        $statusBefore = $s->status;
        $tenant = Tenant::admin()->findOrFail($tenantId);
        $overdueLeft = self::oldestOverdue($s->id) !== null;
        $subData = [];
        $paymentSub = $p['subscription'] ?? null;
        $currentRecurring = $invoice->kind === 'SUBSCRIPTION' && (! Js::truthy($paymentSub) || ! Js::truthy($s->asaasSubscriptionId) || $paymentSub === $s->asaasSubscriptionId);
        if ($currentRecurring) {
            $start = self::recurrenceDate($invoice, $p);
            $cycle = (PlatformInvoiceWrites::afterScheduledChange($s, $start) ? $s->pendingCycle : null) ?? $invoice->cycle ?? $s->cycle;
            $end = B::addCycle($start, $cycle);
            // Primeira fatura prorrogada por mais de um ciclo: o acesso conta do vencimento combinado, senão já nasceria encerrado.
            if (in_array($s->status, ['PENDING_PAYMENT', 'TRIAL'], true) && $end->lt(B::dateOf(B::todaySP()))) {
                $start = $invoice->dueDate;
                $end = B::addCycle($start, $cycle);
            }
            if (! $s->currentPeriodEnd || $end->gt($s->currentPeriodEnd) || $s->status === 'PENDING_PAYMENT' || $s->status === 'TRIAL') {
                $subData += ['currentPeriodStart' => $start, 'currentPeriodEnd' => $end];
            }
        }
        $entitlementEnd = $subData['currentPeriodEnd'] ?? $s->currentPeriodEnd;
        $canActivate = ($currentRecurring || ($s->currentPeriodEnd && $s->status !== 'TRIAL')) && $entitlementEnd && $entitlementEnd->gte(B::dateOf(B::todaySP()));
        $manuallySuspended = $tenant->status === 'SUSPENDED' && ! in_array($tenant->suspendedReason ?? '', ['DELINQUENCY', 'TRIAL_EXPIRED', 'PAYMENT_REQUIRED'], true);
        if ($canActivate && ! $tenant->deletedAt && ! $manuallySuspended && ! $overdueLeft && in_array($s->status, ['TRIAL', 'PENDING_PAYMENT', 'PAST_DUE', 'SUSPENDED', 'ACTIVE'], true)
            && ($s->status !== 'ACTIVE' || $s->pastDueSince || $s->dunningStage !== 0)) {
            $subData += ['status' => 'ACTIVE', 'pastDueSince' => null, 'dunningStage' => 0];
        }
        if ($subData !== []) {
            $s->update($subData);
        }
        if ($canActivate && $statusBefore !== 'CANCELED' && ! $overdueLeft && (in_array($tenant->status, ['TRIAL', 'PAST_DUE', 'SUSPENDED'], true) || ($tenant->status === 'CANCELED' && $statusBefore === 'PENDING_PAYMENT')) && ! $tenant->deletedAt && ! $manuallySuspended) {
            $this->lifecycle->transition($tenantId, 'ACTIVE', 'PAYMENT');
        }
    }

    /** Desfeito o recebimento, o período que ele abriu volta a terminar na data da recorrência; um período posterior não muda. */
    private function withdrawPeriod(PlatformInvoice $invoice, array $p): void
    {
        $s = Subscription::admin()->findOrFail($invoice->subscriptionId);
        $start = self::recurrenceDate($invoice, $p);
        if ($invoice->kind === 'SUBSCRIPTION' && $s->currentPeriodStart?->equalTo($start)) {
            $s->update(['currentPeriodStart' => $s->cycle === 'YEARLY' ? $start->copy()->subYearNoOverflow() : $start->copy()->subMonthNoOverflow(), 'currentPeriodEnd' => $start]);
        }
    }

    /** Fatura vencida mais antiga; a que está em análise depois do vencimento ainda não foi paga. */
    private static function oldestOverdue(string $subscriptionId): ?PlatformInvoice
    {
        return PlatformInvoice::admin()->where('subscriptionId', $subscriptionId)
            ->where(static fn ($w) => $w->where('status', 'OVERDUE')->orWhere(static fn ($a) => $a->where('status', 'AWAITING_RISK_ANALYSIS')->where('dueDate', '<', B::dateOf(B::todaySP()))))
            ->orderBy('dueDate')->first();
    }

    /**
     * Ponto único que revê o atraso quando uma fatura deixa de estar vencida (paga, cancelada ou prorrogada). Sem outra
     * vencida, o escritório sai do atraso e da suspensão que a régua aplicou; a suspensão feita à mão só cai com o
     * pagamento, e a de outro motivo nunca. Sobrando outra, a régua recomeça na etapa dela, para que os avisos saiam.
     *
     * @param  Carbon  $due  vencimento que a fatura tinha antes da mudança
     */
    private function reviewDelinquency(string $subscriptionId, Carbon $due, bool $paid = false): void
    {
        $s = Subscription::admin()->findOrFail($subscriptionId);
        $tenant = Tenant::admin()->findOrFail($s->tenantId);
        $oldest = self::oldestOverdue($s->id);
        if ($oldest) {
            if ($s->status !== 'SUSPENDED' && $due->lt($oldest->dueDate)) {
                $stage = $this->dunning->stageFor(B::daysBetween($oldest->dueDate, B::dateOf(B::todaySP())), $this->dunning->policy());
                $s->update(['dunningStage' => min($s->dunningStage, max(0, $stage - 1))]);
            }

            return;
        }
        $suspended = $tenant->status === 'SUSPENDED';
        if ($tenant->deletedAt || ! in_array($s->status, ['ACTIVE', 'PAST_DUE', 'SUSPENDED'], true) || ($suspended && ($tenant->suspendedReason !== 'DELINQUENCY' || (! $paid && $s->dunningStage < 4)))) {
            return;
        }
        if ($s->status !== 'ACTIVE' || $s->pastDueSince || $s->dunningStage !== 0) {
            $s->update(['status' => 'ACTIVE', 'pastDueSince' => null, 'dunningStage' => 0]);
        }
        if ($suspended || $tenant->status === 'PAST_DUE') {
            $this->lifecycle->transition($s->tenantId, 'ACTIVE', $paid ? 'PAYMENT' : 'NO_OVERDUE_INVOICE');
        }
    }

    /** Aviso de fatura nova, uma vez por fatura. @param ArrayObject<int, callable> $afterCommit */
    private function maybeInvoiceEmail(PlatformInvoice $inv, string $tenantId, ArrayObject $afterCommit): void
    {
        if (! B::isOpen($inv->status)) {
            return;
        }
        if (! $this->subs->billingGeneral()['sendInvoiceEmails']) {
            return;
        }
        $about = $inv->kind !== 'SUBSCRIPTION' && Js::truthy($inv->description) ? [['Referente a', (string) $inv->description]] : [];
        $details = [['Escritório', (string) Tenant::admin()->where('id', $tenantId)->value('name')], ...$about, ['Valor', $this->subs->brl((string) $inv->value)], ['Vencimento', B::brDate($inv->dueDate)]];
        $this->lifecycle->notifyTenantAdmins(
            $tenantId, 'invoice-created', 'Nova fatura disponível — Orvya', 'Nova fatura disponível',
            '<p>Uma nova fatura da assinatura do escritório está disponível.</p>'.MailTemplates::mailDetails($details).'<p>Confira o favorecido, o valor e as condições antes de confirmar o pagamento. Se já pagou, aguarde a confirmação do provedor antes de pagar novamente.</p>',
            Js::truthy($inv->invoiceUrl) ? ['label' => 'Consultar fatura', 'url' => $inv->invoiceUrl] : null,
            new NotificationTransaction($afterCommit, json_encode(['PLATFORM', $tenantId, 'invoice-created', $inv->id])),
            officeLine: false,
        );
    }

    private function handleSubscription(WebhookEvent $evt, array $rs): string
    {
        $ref = (string) ($rs['externalReference'] ?? '');
        $sub = Subscription::admin()->where('asaasSubscriptionId', $rs['id'] ?? null)->first()
            ?? (str_starts_with($ref, 'sub:') ? Subscription::admin()->find(substr($ref, 4)) : null);
        if (! $sub) {
            return 'IGNORED';
        }
        if (Js::truthy($sub->asaasSubscriptionId) && $sub->asaasSubscriptionId !== ($rs['id'] ?? null)) {
            return 'IGNORED';
        }
        // Enquanto a emissão nova não responde, o que está gravado é a recorrência antiga: o aviso dela não encerra a espera.
        $event = $evt->eventType;
        $alive = in_array($event, ['SUBSCRIPTION_CREATED', 'SUBSCRIPTION_UPDATED'], true) && ($rs['status'] ?? null) === 'ACTIVE';
        if (SubscriptionGateway::issuing($sub) && (Js::truthy($sub->asaasSubscriptionId) || ! $alive)) {
            return 'IGNORED';
        }
        if ($event === 'SUBSCRIPTION_CREATED' || $event === 'SUBSCRIPTION_UPDATED') {
            $sub->update(['asaasStatus' => $rs['status'] ?? $sub->asaasStatus, 'lastSyncedAt' => Carbon::now()]);

            return 'PROCESSED';
        }
        if ($event === 'SUBSCRIPTION_INACTIVATED' || $event === 'SUBSCRIPTION_DELETED') {
            $ours = $sub->lastAsaasOpAt && (Js::now() - B::ms($sub->lastAsaasOpAt)) < 600000;
            $sub->update(['asaasStatus' => 'INACTIVE', 'lastSyncedAt' => Carbon::now()]);
            // Uma divergência por caso: o provedor manda inativada e removida para a mesma assinatura.
            $known = ReconciliationItem::admin()->where('type', 'SUBSCRIPTION_MISMATCH')->where('localRef', $sub->id)->where('status', 'OPEN')->exists();
            if (! $ours && ! $known && $sub->status !== 'CANCELED') {
                Db::adminTx(static function () use ($sub, $rs) {
                    $run = ReconciliationRun::admin()->create(['scope' => 'WEBHOOK', 'status' => 'DONE', 'finishedAt' => Carbon::now(), 'totals' => ['checked' => 1, 'divergences' => 1, 'autoFixed' => 0, 'open' => 1]]);
                    ReconciliationItem::admin()->create(['runId' => $run->id, 'tenantId' => $sub->tenantId, 'type' => 'SUBSCRIPTION_MISMATCH', 'localRef' => $sub->id, 'localSnapshot' => ['status' => $sub->status, 'asaasSubscriptionId' => $sub->asaasSubscriptionId], 'remoteSnapshot' => $rs]);
                });
                $this->lifecycle->notifySuperAdmins('subscription-mismatch', 'Divergência de assinatura — Orvya', 'Confira a conciliação da assinatura', '<p>A assinatura <strong>'.$this->lifecycle->esc((string) ($rs['id'] ?? '')).'</strong> foi inativada no Asaas sem uma operação correspondente no Orvya.</p><p>Confira o histórico e a situação nos dois sistemas antes de realizar ajustes na assinatura.</p>');
            }

            return 'PROCESSED';
        }

        return 'IGNORED';
    }
}
