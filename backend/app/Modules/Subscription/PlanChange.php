<?php

namespace App\Modules\Subscription;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\Tenant;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;

/**
 * Troca de plano (doc 06 §A.5.2), extraída de SubscriptionService sem alteração de comportamento. A derivação de
 * `when`, o cálculo do pro-rata, o operationId idempotente da fatura de ajuste, a ordem entre atualização remota e
 * transação local e a sincronia da cota de monitoramento ficam exatamente como estavam.
 */
class PlanChange
{
    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private SubscriptionLock $lock,
        private SubscriptionQuota $quota,
        private SubscriptionLookup $lookup,
        private SubscriptionViews $views,
        private PlatformInvoiceWrites $invoices,
        private SubscriptionGateway $gateway,
    ) {}

    /**
     * Excessos de uso em relação aos limites de um plano (downgrade, doc 06 §A.5.2).
     *
     * @return list<array{key: string, label: string, used: int|float, max: int|float}>
     */
    public function limitExcess(string $tenantId, Plan $plan, ?Carbon $effectiveAt = null): array
    {
        $effectiveAt ??= Carbon::now();
        $usage = $this->limits->usage($tenantId);
        $custom = Tenant::admin()->where('id', $tenantId)->first(['customLimits'])?->customLimits;
        $custom = is_array($custom) ? $custom : [];
        $eff = static function (string $k, int|float $base) use ($custom, $effectiveAt) {
            $o = $custom[$k] ?? null;
            if (is_array($o) && (! Js::truthy($o['expiresAt'] ?? null) || Carbon::parse((string) $o['expiresAt'])->gt($effectiveAt))) {
                return Js::number($o['value'] ?? null);
            }

            return $base;
        };
        $checks = [
            ['maxUsers', $usage['users'], $eff('maxUsers', $plan->maxUsers)],
            ['publicationNames', $usage['publicationNames'], $eff('publicationNames', $plan->publicationNames)],
            ['monitoredLawsuits', $usage['monitoredLawsuits'] + ($usage['suspendedMonitorings'] ?? 0), $eff('monitoredLawsuits', $plan->monitoredLawsuits)],
        ];
        $out = [];
        foreach ($checks as [$key, $used, $max]) {
            if ($used > $max) {
                $out[] = ['key' => $key, 'label' => Schemas::LIMIT_LABEL[$key], 'used' => $used, 'max' => $max];
            }
        }

        return $out;
    }

    /**
     * @param  array{planCode: string, cycle: string, when?: string, customPrice?: ?string}  $input
     * @return array<string, mixed>
     */
    private function preparePlanChange(string $tenantId, array $input, string $actor): array
    {
        $s = $this->lookup->load($tenantId);
        if ($s->tenant->deletedAt) {
            throw Errors::notFound('Escritório não encontrado.');
        }
        $cycle = $input['cycle'];
        $plan = $this->lookup->plan($input['planCode'], ['requirePublic' => $actor === 'TENANT']);
        if ($s->status === 'CANCELED') {
            throw Errors::conflict('SUBSCRIPTION_CANCELED', 'A assinatura está cancelada. Contrate um novo plano.');
        }
        if ($s->status === 'PENDING_PAYMENT') {
            throw Errors::conflict('CHECKOUT_PENDING', 'Conclua ou cancele a contratação aguardando pagamento antes de alterar o plano.');
        }
        if ($s->cancelAt) {
            throw Errors::conflict('CANCELLATION_SCHEDULED', 'Desfaça o cancelamento agendado antes de alterar o plano.');
        }
        // Super Admin: omissão preserva o acordo; somente null explícito remove o preço negociado.
        // O escritório não negocia preço: a troca feita por ele volta ao valor de tabela.
        $customPrice = $actor === 'TENANT' ? null : (! array_key_exists('customPrice', $input) ? B::money2($s->customPrice) : $input['customPrice']);
        $newPrice = $customPrice !== null ? (float) Js::number($customPrice) : B::planPrice($plan, $cycle);
        if ($newPrice === null) {
            throw Errors::field('cycle', 'Este plano não está disponível neste ciclo.');
        }
        if ($actor === 'TENANT' && ! $s->isComplimentary && ! Js::truthy($s->asaasSubscriptionId) && $newPrice > 0) {
            throw Errors::conflict('CHECKOUT_REQUIRED', 'Conclua a contratação e o pagamento deste plano pelo checkout.');
        }
        $curPrice = B::subscriptionValue($s, $s->plan);
        if ($s->planId === $plan->id && $s->cycle === $cycle && $newPrice == $curPrice && $customPrice === B::money2($s->customPrice)) {
            throw Errors::conflict('SAME_PLAN', 'Este já é o plano e valor atuais.');
        }
        $curMonthly = $s->cycle === 'YEARLY' ? $curPrice / 12 : $curPrice;
        $newMonthly = $cycle === 'YEARLY' ? $newPrice / 12 : $newPrice;
        $isUpgrade = ! ($s->cycle === 'YEARLY' && $cycle === 'MONTHLY') && ($newMonthly > $curMonthly || ($s->cycle === 'MONTHLY' && $cycle === 'YEARLY'));
        $paid = in_array($s->status, ['ACTIVE', 'PAST_DUE', 'SUSPENDED'], true) && ! $s->isComplimentary && Js::truthy($s->asaasSubscriptionId);
        $when = $input['when'] ?? ($isUpgrade ? 'NOW_PRORATA' : 'NEXT_RENEWAL');
        if ($actor === 'TENANT') {
            $when = $isUpgrade ? 'NOW_PRORATA' : 'NEXT_RENEWAL';
        }
        if (! $paid && $when === 'NEXT_RENEWAL' && ! $s->currentPeriodEnd) {
            $when = 'NOW_NO_CHARGE';
        }
        if (! $paid && $when === 'NOW_PRORATA') {
            $when = 'NOW_NO_CHARGE';
        }

        $now = Carbon::now();
        $excess = $this->limitExcess($tenantId, $plan, $when === 'NEXT_RENEWAL' ? ($s->currentPeriodEnd ?? $now) : $now);

        $today = B::dateOf(B::todaySP());
        $start = $s->currentPeriodStart ? B::dateOf(B::isoOf($s->currentPeriodStart)) : $today;
        $end = $s->currentPeriodEnd ? B::dateOf(B::isoOf($s->currentPeriodEnd)) : B::addCycle($start, $s->cycle);
        $daysPeriod = max(1, B::daysBetween($start, $end));
        $remaining = min($daysPeriod, B::daysBetween($today, $end));
        $charge = 0.0;
        if ($paid && $when === 'NOW_PRORATA') {
            if ($s->cycle === $cycle) {
                $charge = B::proration($newPrice, $curPrice, $remaining, $daysPeriod);
            } elseif ($s->cycle === 'MONTHLY' && $cycle === 'YEARLY') {
                $charge = B::yearlyUpgradeCharge($newPrice, $curPrice, $remaining, $daysPeriod);
            }
            if (! Js::truthy($s->asaasCustomerId)) {
                throw Errors::conflict('NO_ASAAS_CUSTOMER', 'A assinatura não possui cliente de cobrança. Revise o cadastro antes de alterar o plano.');
            }
            if ($charge < $this->lookup->billingGeneral()['minProrationValue']) {
                $charge = 0.0;
            }
        }
        $operationId = 'pc_'.substr(hash('sha256', json_encode([$s->id, $s->planVersion, $plan->id, $cycle, $customPrice, $when], Controller::JSON_FLAGS)), 0, 40);
        $previousInvoice = $paid && $when === 'NOW_PRORATA' ? PlatformInvoice::admin()->find($operationId) : null;
        if ($previousInvoice && $previousInvoice->status !== 'CANCELED') {
            $charge = (float) Js::number($previousInvoice->value);
        }
        $quote = [
            'current' => ['planCode' => $s->plan->code, 'planName' => $s->plan->name, 'cycle' => $s->cycle, 'price' => B::fixed2($curPrice)],
            'next' => ['planCode' => $plan->code, 'planName' => $plan->name, 'cycle' => $cycle, 'price' => B::fixed2($newPrice)],
            'when' => $when,
            'effectiveAt' => $when === 'NEXT_RENEWAL' ? B::isoOf($s->currentPeriodEnd ?? $now) : B::todaySP(),
            'renewalAt' => B::isoOf($when !== 'NEXT_RENEWAL' && $paid && $s->cycle === 'MONTHLY' && $cycle === 'YEARLY' ? B::addCycle($today, 'YEARLY') : $s->currentPeriodEnd),
            'prorationAmount' => B::fixed2(max(0, $charge)),
            'excess' => $excess,
        ];
        $quoteToken = SubscriptionRows::token($quote + ['tenantId' => $tenantId, 'actor' => $actor, 'version' => SubscriptionRows::iso($s->updatedAt)]);

        return [
            's' => $s, 'plan' => $plan, 'cycle' => $cycle, 'customPrice' => $customPrice, 'newPrice' => $newPrice, 'curPrice' => $curPrice, 'newMonthly' => $newMonthly, 'curMonthly' => $curMonthly,
            'paid' => $paid, 'when' => $when, 'now' => $now, 'operationId' => $operationId, 'quote' => $quote + ['quoteToken' => $quoteToken],
        ];
    }

    /** @param array<string, mixed> $input */
    public function previewChangePlan(string $tenantId, array $input, string $actor): array
    {
        return $this->preparePlanChange($tenantId, $input, $actor)['quote'];
    }

    /**
     * Troca de plano (doc 06 §A.5.2): upgrade imediato com pro-rata; downgrade/redução de ciclo na renovação.
     * `when` é derivado para o escritório; o Super Admin pode forçar NOW_NO_CHARGE e preço customizado.
     * Uso acima dos limites do novo plano não bloqueia a mudança (a prévia informa o excesso em `excess`).
     *
     * @param  array<string, mixed>  $input
     */
    public function changePlan(string $tenantId, array $input, string $actor): array
    {
        return $this->lock->withLock($tenantId, function () use ($tenantId, $input, $actor) {
            ['s' => $s, 'plan' => $plan, 'cycle' => $cycle, 'customPrice' => $customPrice, 'newPrice' => $newPrice, 'newMonthly' => $newMonthly, 'curMonthly' => $curMonthly,
                'paid' => $paid, 'when' => $when, 'now' => $now, 'operationId' => $operationId, 'quote' => $quote] = $this->preparePlanChange($tenantId, $input, $actor);
            if (Js::truthy($input['quoteToken'] ?? null) && $input['quoteToken'] !== $quote['quoteToken']) {
                throw Errors::conflict('PREVIEW_CHANGED', 'A assinatura ou os valores mudaram. Atualize a prévia antes de confirmar.');
            }
            // O uso acima dos limites do novo plano não impede a mudança: os itens existentes são preservados,
            // novas inclusões ficam bloqueadas até o uso voltar ao limite e os monitoramentos excedentes são suspensos.

            $before = ['planCode' => $s->plan->code, 'cycle' => $s->cycle, 'customPrice' => B::money2($s->customPrice)];
            $auditAction = $actor === 'ADMIN' ? 'tenant.plan.change' : 'subscription.plan.change';

            if ($when === 'NEXT_RENEWAL') {
                $at = $s->currentPeriodEnd ?? Carbon::now();
                if (Js::truthy($s->asaasSubscriptionId) && ! $s->isComplimentary) {
                    $this->gateway->updateRemoteValue($this->gateway->asaas()->platform(), $s, $newPrice, $cycle, $plan, B::isoOf($at));
                }
                Db::adminTx(function () use ($s, $plan, $cycle, $at, $newPrice, $customPrice, $auditAction, $tenantId, $before, $when) {
                    SubscriptionRows::saveSub($s->id, ['pendingPlanId' => $plan->id, 'pendingCycle' => $cycle, 'pendingChangeAt' => $at, 'pendingPrice' => B::fixed2($newPrice), 'pendingCustomPrice' => $customPrice]);
                    $this->audit->log(['action' => $auditAction, 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => $before, 'after' => ['pendingPlan' => $plan->code, 'pendingCycle' => $cycle, 'at' => $at, 'when' => $when]]);
                });

                return ['subscription' => $this->views->subscriptionView($this->lookup->load($tenantId)), 'prorationInvoice' => null, 'scheduled' => true, 'effectiveAt' => $at];
            }

            $prorationInvoice = null;
            $periodData = [];
            if ($paid && $when === 'NOW_PRORATA') {
                $gw = $this->gateway->asaas()->platform();
                $charge = (float) Js::number($quote['prorationAmount']);
                if ($charge > 0 && Js::truthy($s->asaasCustomerId)) {
                    $inv = PlatformInvoice::upsertOne(['id' => $operationId], [
                        'externalReference' => "inv:$operationId", 'subscriptionId' => $s->id, 'tenantId' => $tenantId, 'kind' => 'PRORATION',
                        'description' => "Ajuste pro-rata — Plano {$plan->name}", 'value' => B::fixed2($charge), 'dueDate' => B::dateOf(B::addDaysIso(B::todaySP(), 1)),
                        'status' => 'PENDING', 'billingType' => B::hostedBillingType($s->billingType),
                    ], [], 'admin');
                    $p = B::arr(Js::truthy($inv->asaasPaymentId) ? $gw->getPayment($inv->asaasPaymentId) : $gw->findPaymentByExternalReference("inv:{$inv->id}"))
                        ?? B::arr($gw->createPayment([
                            'customer' => $s->asaasCustomerId, 'billingType' => B::hostedBillingType($s->billingType), 'value' => $charge, 'dueDate' => B::isoOf($inv->dueDate),
                            'description' => $inv->description, 'externalReference' => "inv:{$inv->id}",
                        ]));
                    $prorationInvoice = $this->invoices->upsertInvoiceFromPayment($s, $p, 'PRORATION', $inv->description);
                }
                if ($s->cycle === 'MONTHLY' && $cycle === 'YEARLY') {
                    $end = B::addCycle(B::dateOf(B::todaySP()), 'YEARLY');
                    $this->gateway->updateRemoteValue($gw, $s, $newPrice, $cycle, $plan, B::isoOf($end), true);
                    $periodData = ['currentPeriodStart' => B::dateOf(B::todaySP()), 'currentPeriodEnd' => $end];
                } else {
                    $this->gateway->updateRemoteValue($gw, $s, $newPrice, $cycle, $plan);
                }
            } elseif (Js::truthy($s->asaasSubscriptionId) && ! $s->isComplimentary) {
                $this->gateway->updateRemoteValue($this->gateway->asaas()->platform(), $s, $newPrice, $cycle, $plan);
            }

            Db::adminTx(function () use ($s, $plan, $cycle, $newPrice, $customPrice, $periodData, $auditAction, $tenantId, $before, $when, $prorationInvoice, $newMonthly, $curMonthly) {
                SubscriptionRows::saveSub($s->id, [
                    'planId' => $plan->id, 'cycle' => $cycle, 'contractedPrice' => B::fixed2($newPrice), 'planVersion' => SubscriptionRows::planVersionUp(),
                    'billingType' => Js::truthy($s->billingType) ? Schemas::planBillingType($s->billingType) : null, 'lastAsaasOpAt' => Carbon::now(), 'customPrice' => $customPrice,
                ] + SubscriptionRows::PENDING_CLEAR + $periodData);
                $this->audit->log([
                    'action' => $auditAction, 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => $before,
                    'after' => ['planCode' => $plan->code, 'cycle' => $cycle, 'when' => $when, 'proration' => $prorationInvoice ? B::money2($prorationInvoice->value) : null, 'deltaMrr' => B::round2($newMonthly - $curMonthly)],
                ]);
            });
            $this->quota->syncMonitoringQuota($tenantId);

            return [
                'subscription' => $this->views->subscriptionView($this->lookup->load($tenantId)),
                'prorationInvoice' => $prorationInvoice ? SubscriptionViews::invoiceView($prorationInvoice) : null, 'scheduled' => false, 'effectiveAt' => $now,
            ];
        });
    }
}
