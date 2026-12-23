<?php

namespace App\Modules\Subscription;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Core\Support\Js;
use App\Models\AuditLog;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Modules\Asaas\AsaasGateway;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Troca de plano (doc 06 §A.5.2). A cobrança do ajuste é emitida antes de alterar a recorrência e só fica em aberto na
 * transação que troca o plano: a troca recusada ou interrompida a encerra aqui e no provedor.
 */
class PlanChange
{
    /** Motivo da fatura do ajuste enquanto a troca não se conclui: ela só fica em aberto junto com o plano novo. */
    private const UNFINISHED = 'Mudança de plano não concluída.';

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
        // O fim do período é data pura (meia-noite UTC); um instante conta pelo dia em São Paulo.
        $day = $effectiveAt?->copy()->setTimezone($effectiveAt->isStartOfDay() ? 'UTC' : 'America/Sao_Paulo')->toDateString();
        $usage = $this->limits->usage($tenantId);
        $custom = Tenant::admin()->where('id', $tenantId)->first(['customLimits'])?->customLimits;
        $custom = is_array($custom) ? $custom : [];
        $eff = static function (string $k, int|float $base) use ($custom, $day) {
            $o = $custom[$k] ?? null;
            if (PlanLimitsService::customActive($o, $day)) {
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
        $curPrice = B::subscriptionValue($s, $s->plan);
        // No plano gratuito não há período pago nem recorrência a alterar, mesmo que a antiga ainda esteja gravada.
        if ($actor === 'TENANT' && ! $s->isComplimentary && (! Js::truthy($s->asaasSubscriptionId) || $curPrice == 0) && $newPrice > 0) {
            throw Errors::conflict('CHECKOUT_REQUIRED', 'Conclua a contratação e o pagamento deste plano pelo checkout.');
        }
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
        $charge = 0.0;
        if ($paid && $when === 'NOW_PRORATA') {
            $periods = $this->paidPeriods($s, $today, $start, $end);
            if ($s->cycle === $cycle) {
                $charge = array_sum(array_map(static fn ($p) => B::proration($newPrice, $curPrice, $p[0], $p[1]), $periods));
            } elseif ($s->cycle === 'MONTHLY' && $cycle === 'YEARLY') {
                $earlier = array_sum(array_map(static fn ($p) => B::proration($curPrice, 0, $p[0], $p[1]), array_slice($periods, 1)));
                $charge = B::yearlyUpgradeCharge($newPrice, $curPrice, $periods[0][0], $periods[0][1]) - $earlier;
            }
            if (! Js::truthy($s->asaasCustomerId)) {
                throw Errors::conflict('NO_ASAAS_CUSTOMER', 'A assinatura não possui cliente de cobrança. Revise o cadastro antes de alterar o plano.');
            }
            if ($charge < $this->lookup->billingGeneral()['minProrationValue']) {
                $charge = 0.0;
            }
        }
        $operationId = 'pc_'.substr(hash('sha256', json_encode([$s->id, $s->planVersion, $plan->id, $cycle, $customPrice, $when], Controller::JSON_FLAGS)), 0, 40);
        $previousInvoice = null;
        if ($paid && $when === 'NOW_PRORATA') {
            [$operationId, $previousInvoice] = $this->prorationRow($operationId);
            if ($previousInvoice && $previousInvoice->status !== 'CANCELED' && Js::truthy($previousInvoice->asaasPaymentId)) {
                $charge = (float) Js::number($previousInvoice->value);
            }
        }
        $quote = [
            'current' => ['planCode' => $s->plan->code, 'planName' => $s->plan->name, 'cycle' => $s->cycle, 'price' => B::fixed2($curPrice)],
            'next' => ['planCode' => $plan->code, 'planName' => $plan->name, 'cycle' => $cycle, 'price' => B::fixed2($newPrice)],
            'when' => $when,
            'effectiveAt' => $when === 'NEXT_RENEWAL' ? B::isoOf(SubscriptionRows::effectiveOn($s->currentPeriodEnd ?? $now)) : B::todaySP(),
            'renewalAt' => B::isoOf($when !== 'NEXT_RENEWAL' && $paid && $s->cycle === 'MONTHLY' && $cycle === 'YEARLY' ? B::addCycle($today, 'YEARLY') : $s->currentPeriodEnd),
            'prorationAmount' => B::fixed2(max(0, $charge)),
            'excess' => $excess,
        ];
        $quoteToken = SubscriptionRows::token($quote + ['tenantId' => $tenantId, 'actor' => $actor, 'version' => SubscriptionRows::iso($s->updatedAt)]);

        return [
            's' => $s, 'plan' => $plan, 'cycle' => $cycle, 'customPrice' => $customPrice, 'newPrice' => $newPrice, 'curPrice' => $curPrice, 'newMonthly' => $newMonthly, 'curMonthly' => $curMonthly,
            'paid' => $paid, 'when' => $when, 'now' => $now, 'operationId' => $operationId, 'previousInvoice' => $previousInvoice, 'quote' => $quote + ['quoteToken' => $quoteToken],
        ];
    }

    /**
     * Dias pagos de hoje em diante, período a período: [dias que faltam, dias do período]. Quem pagou a renovação
     * adiantada tem, além do período gravado na assinatura, os que vêm antes dele.
     *
     * @return non-empty-list<array{0: int, 1: int}>
     */
    private function paidPeriods(Subscription $s, Carbon $today, Carbon $start, Carbon $end): array
    {
        $days = max(1, B::daysBetween($start, $end));
        $periods = [[min($days, B::daysBetween($today, $end)), $days]];
        if ($start->lte($today)) {
            return $periods;
        }
        $contract = $this->lookup->checkoutStart($s)?->createdAt;
        // A fatura prorrogada paga os dias da data original dela, não da nova.
        $due = 'COALESCE("originalDueDate", "dueDate")';
        $paid = PlatformInvoice::admin()->where('subscriptionId', $s->id)->where('kind', 'SUBSCRIPTION')->whereIn('status', B::PAID_STATUSES)->whereRaw("$due < ?", [$start])
            ->when($contract, static fn ($q) => $q->where('createdAt', '>=', $contract))->orderByRaw("$due desc")->get(['dueDate', 'originalDueDate', 'cycle']);
        foreach ($paid as $inv) {
            $from = B::dateOf(B::isoOf($inv->originalDueDate ?? $inv->dueDate));
            // A fatura que não alcança o período seguinte não pagou os dias até ele.
            if ($start->lte($today) || B::addCycle($from, $inv->cycle ?? $s->cycle)->lt($start)) {
                break;
            }
            $days = max(1, B::daysBetween($from, $start));
            $periods[] = [min($days, B::daysBetween($today, $start)), $days];
            $start = $from;
        }

        return $periods;
    }

    /**
     * Fatura do ajuste desta troca. A que foi cancelada, estornada ou contestada encerrou aquela cobrança: a nova
     * tentativa ganha outra, em vez de trocar o plano com uma fatura que ninguém mais vai pagar.
     *
     * @return array{0: string, 1: ?PlatformInvoice}
     */
    private function prorationRow(string $operationId): array
    {
        for ($n = 1; ; $n++) {
            $id = $n === 1 ? $operationId : "{$operationId}_$n";
            $inv = PlatformInvoice::admin()->find($id);
            if (! $inv || B::isOpen($inv->status) || B::isPaid($inv->status) || $inv->failureReason === self::UNFINISHED) {
                return [$id, $inv];
            }
        }
    }

    /** Emite, ou reaproveita, a cobrança do ajuste. A fatura nasce encerrada: uma falha no meio não vira dívida. */
    private function issueProration(AsaasGateway $gw, Subscription $s, Plan $plan, string $id, ?PlatformInvoice $inv, float $charge): PlatformInvoice
    {
        if ($inv && B::isPaid($inv->status)) {
            return $inv;
        }
        $billingType = B::hostedBillingType($s->billingType);
        $due = B::addDaysIso(B::todaySP(), 1);
        $inv ??= PlatformInvoice::admin()->create([
            'id' => $id, 'externalReference' => "inv:$id", 'subscriptionId' => $s->id, 'tenantId' => $s->tenantId, 'kind' => 'PRORATION',
            'description' => "Ajuste pro-rata — Plano {$plan->name}", 'value' => B::fixed2($charge), 'dueDate' => B::dateOf($due),
            'status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'failureReason' => self::UNFINISHED, 'billingType' => $billingType,
        ]);
        $p = $this->remoteProration($gw, $inv);
        if (! $p || ! empty($p['deleted'])) {
            $p = B::arr($gw->createPayment([
                'customer' => $s->asaasCustomerId, 'billingType' => $billingType, 'value' => $charge, 'dueDate' => $due,
                'description' => $inv->description, 'externalReference' => "inv:{$inv->id}",
            ]));
        } elseif (self::unpaid($p) && (strcmp((string) $p['dueDate'], B::todaySP()) < 0 || B::cents($p['value'] ?? 0) !== B::cents($charge))) {
            $p = B::arr($gw->updatePayment($p['id'], ['value' => $charge, 'dueDate' => $due]));
        }

        return $this->invoices->upsertInvoiceFromPayment($s, $p, 'PRORATION', $inv->description);
    }

    /** @return array<string, mixed>|null */
    private function remoteProration(AsaasGateway $gw, PlatformInvoice $inv): ?array
    {
        if (Js::truthy($inv->asaasPaymentId) && ! SubscriptionGateway::inEnvironment($gw, $inv->asaasPaymentId)) {
            return null;
        }

        return B::arr(Js::truthy($inv->asaasPaymentId) ? $gw->getPayment($inv->asaasPaymentId) : $gw->findPaymentByExternalReference("inv:{$inv->id}"));
    }

    /** @param array<string, mixed> $p */
    private static function unpaid(array $p): bool
    {
        return in_array($p['status'] ?? null, ['PENDING', 'OVERDUE'], true);
    }

    /** Encerra o ajuste de uma troca que não valeu: primeiro aqui, para nunca virar atraso, e depois no provedor. */
    private function dropProration(AsaasGateway $gw, PlatformInvoice $inv): void
    {
        PlatformInvoice::admin()->where('id', $inv->id)->whereIn('status', ['PENDING', 'OVERDUE'])
            ->update(['status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'failureReason' => self::UNFINISHED, 'updatedAt' => Carbon::now()]);
        $p = $this->remoteProration($gw, $inv);
        if ($p && empty($p['deleted']) && self::unpaid($p)) {
            if (! Js::truthy($inv->asaasPaymentId)) {
                // A resposta da emissão se perdeu: com o id, uma exclusão que falhar agora ainda acha a cobrança depois.
                PlatformInvoice::admin()->where('id', $inv->id)->update(['asaasPaymentId' => $p['id'], 'updatedAt' => Carbon::now()]);
            }
            // Sem a referência, o aviso atrasado desta exclusão não alcança a cobrança que uma nova tentativa puser no lugar.
            $gw->updatePayment($p['id'], ['externalReference' => "encerrada:{$inv->id}"]);
            $gw->deletePayment($p['id']);
        }
    }

    /** A troca falhou: encerra o ajuste dela. O que o provedor recusar agora sai na próxima mudança de plano ou no cancelamento. */
    private function undoProration(AsaasGateway $gw, string $id): void
    {
        $inv = PlatformInvoice::admin()->find($id);
        if (! $inv) {
            return;
        }
        try {
            $this->dropProration($gw, $inv);
        } catch (Throwable $e) {
            Log::warning("Ajuste $id encerrado no Orvya e ainda no provedor: ".$e->getMessage());
        }
    }

    /**
     * Encerra as sobras das trocas anteriores que não se concluíram, menos a que está sendo refeita. A troca concluída
     * registra a auditoria depois de criar a fatura; em aberto e mais nova que a última conclusão, a fatura é sobra.
     */
    private function dropUnfinished(Subscription $s, ?string $keep): void
    {
        $done = AuditLog::admin()->where('entityId', $s->id)->whereIn('action', ['subscription.plan.change', 'tenant.plan.change'])
            ->whereRaw('"after"->>\'planCode\' IS NOT NULL')->orderBy('createdAt', 'desc')->first(['createdAt'])?->createdAt;
        $rows = PlatformInvoice::admin()->where('subscriptionId', $s->id)->where('kind', 'PRORATION')->where('id', '!=', (string) $keep)
            ->where(static fn ($w) => $w->where(static fn ($x) => $x->where('failureReason', self::UNFINISHED)->where('status', 'CANCELED'))
                ->orWhere(static fn ($x) => $x->whereIn('status', ['PENDING', 'OVERDUE'])->when($done, static fn ($y) => $y->where('createdAt', '>', $done))))
            ->get();
        foreach ($rows as $inv) {
            $this->dropProration($this->gateway->asaas()->platform(), $inv);
        }
    }

    /** No cancelamento: o ajuste já encerrado aqui, e ainda vivo no provedor porque a exclusão falhou, deixa de ser pagável. */
    public function dropRemaining(Subscription $s): void
    {
        foreach (PlatformInvoice::admin()->where('subscriptionId', $s->id)->where('kind', 'PRORATION')->where('status', 'CANCELED')->where('failureReason', self::UNFINISHED)->get() as $inv) {
            $this->dropProration($this->gateway->asaas()->platform(), $inv);
        }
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
                'paid' => $paid, 'when' => $when, 'now' => $now, 'operationId' => $operationId, 'previousInvoice' => $previousInvoice, 'quote' => $quote] = $this->preparePlanChange($tenantId, $input, $actor);
            if (Js::truthy($input['quoteToken'] ?? null) && $input['quoteToken'] !== $quote['quoteToken']) {
                throw Errors::conflict('PREVIEW_CHANGED', 'A assinatura ou os valores mudaram. Atualize a prévia antes de confirmar.');
            }
            // O uso acima dos limites do novo plano não impede a mudança: os itens existentes são preservados,
            // novas inclusões ficam bloqueadas até o uso voltar ao limite e os monitoramentos excedentes são suspensos.

            $charge = $paid && $when === 'NOW_PRORATA' ? (float) Js::number($quote['prorationAmount']) : 0.0;
            $this->dropUnfinished($s, $charge > 0 ? $operationId : null);

            $before = ['planCode' => $s->plan->code, 'cycle' => $s->cycle, 'customPrice' => B::money2($s->customPrice)];
            $auditAction = $actor === 'ADMIN' ? 'tenant.plan.change' : 'subscription.plan.change';

            if ($when === 'NEXT_RENEWAL') {
                $at = $s->currentPeriodEnd ?? Carbon::now();
                if (Js::truthy($s->asaasSubscriptionId) && ! $s->isComplimentary) {
                    $this->gateway->updateRemoteValue($this->gateway->asaas()->platform(), $s, $newPrice, $cycle, $plan, B::isoOf($at));
                }
                Db::adminTx(function () use ($s, $plan, $cycle, $at, $newPrice, $customPrice, $auditAction, $tenantId, $before, $when) {
                    SubscriptionRows::saveSub($s->id, ['pendingPlanId' => $plan->id, 'pendingCycle' => $cycle, 'pendingChangeAt' => $at, 'pendingPrice' => B::fixed2($newPrice), 'pendingCustomPrice' => $customPrice, 'lastAsaasOpAt' => Carbon::now()]);
                    $this->audit->log(['action' => $auditAction, 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => $before, 'after' => ['pendingPlan' => $plan->code, 'pendingCycle' => $cycle, 'at' => $at, 'when' => $when]]);
                });

                return ['subscription' => $this->views->subscriptionView($this->lookup->load($tenantId)), 'prorationInvoice' => null, 'scheduled' => true, 'effectiveAt' => SubscriptionRows::effectiveOn($at)];
            }

            $prorationInvoice = null;
            $periodData = [];
            if ($paid && $when === 'NOW_PRORATA') {
                $gw = $this->gateway->asaas()->platform();
                // A troca que o provedor vai recusar é recusada antes de emitir a cobrança do ajuste.
                $this->gateway->assertChangeable($gw, $s);
                try {
                    if ($charge > 0) {
                        $prorationInvoice = $this->issueProration($gw, $s, $plan, $operationId, $previousInvoice, $charge);
                    }
                    if ($s->cycle === 'MONTHLY' && $cycle === 'YEARLY') {
                        $end = B::addCycle(B::dateOf(B::todaySP()), 'YEARLY');
                        $this->gateway->updateRemoteValue($gw, $s, $newPrice, $cycle, $plan, B::isoOf($end), true);
                        $periodData = ['currentPeriodStart' => B::dateOf(B::todaySP()), 'currentPeriodEnd' => $end];
                    } else {
                        $this->gateway->updateRemoteValue($gw, $s, $newPrice, $cycle, $plan);
                    }
                } catch (Throwable $e) {
                    $this->undoProration($gw, $operationId);
                    throw $e;
                }
            } elseif (Js::truthy($s->asaasSubscriptionId) && ! $s->isComplimentary) {
                $this->gateway->updateRemoteValue($this->gateway->asaas()->platform(), $s, $newPrice, $cycle, $plan);
            }

            // Teste, cortesia e suspenso não somam receita: mudar o plano deles não é expansão nem perda.
            $deltaMrr = in_array($s->status, ['ACTIVE', 'PAST_DUE'], true) && ! $s->isComplimentary ? B::round2($newMonthly - $curMonthly) : 0;
            Db::adminTx(function () use ($s, $plan, $cycle, $newPrice, $customPrice, $periodData, $auditAction, $tenantId, $before, $when, $prorationInvoice, $deltaMrr) {
                SubscriptionRows::saveSub($s->id, [
                    'planId' => $plan->id, 'cycle' => $cycle, 'contractedPrice' => B::fixed2($newPrice), 'planVersion' => SubscriptionRows::planVersionUp(),
                    'billingType' => Js::truthy($s->billingType) ? Schemas::planBillingType($s->billingType) : null, 'lastAsaasOpAt' => Carbon::now(), 'customPrice' => $customPrice,
                ] + SubscriptionRows::PENDING_CLEAR + $periodData);
                if ($prorationInvoice) {
                    PlatformInvoice::admin()->where('id', $prorationInvoice->id)->whereIn('status', ['CANCELED', 'OVERDUE'])
                        ->update(['status' => 'PENDING', 'canceledAt' => null, 'failureReason' => null, 'updatedAt' => Carbon::now()]);
                }
                $this->audit->log([
                    'action' => $auditAction, 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => $before,
                    'after' => ['planCode' => $plan->code, 'cycle' => $cycle, 'when' => $when, 'proration' => $prorationInvoice ? B::money2($prorationInvoice->value) : null, 'deltaMrr' => $deltaMrr],
                ]);
            });
            $this->quota->syncMonitoringQuota($tenantId);

            return [
                'subscription' => $this->views->subscriptionView($this->lookup->load($tenantId)),
                'prorationInvoice' => $prorationInvoice ? SubscriptionViews::invoiceView($prorationInvoice->refresh()) : null, 'scheduled' => false, 'effectiveAt' => $now,
            ];
        });
    }
}
