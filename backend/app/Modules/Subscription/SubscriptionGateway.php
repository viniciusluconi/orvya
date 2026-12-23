<?php

namespace App\Modules\Subscription;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Support\Js;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Modules\Asaas\AsaasGateway;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Conversa da assinatura com o provedor de cobrança, extraída de SubscriptionService sem alteração de comportamento:
 * resolução do gateway, verificação de ambiente e reaproveitamento do próprio pipeline de webhooks para aplicar uma
 * cobrança lida do provedor, na mesma ordem de eventos e com a mesma ingestão `inline => await`.
 */
class SubscriptionGateway
{
    /**
     * Minutos em que uma emissão sem resposta trava outra. Passa com folga do prazo da requisição ao provedor e da
     * validade da trava da assinatura: depois disso nenhuma emissão antiga ainda está a caminho.
     */
    private const ISSUANCE_WAIT_MINUTES = 10;

    public function __construct(
        private SubscriptionLookup $lookup,
        private PlatformInvoiceWrites $invoices,
    ) {}

    public function asaas(): AsaasService
    {
        return app(AsaasService::class);
    }

    private function webhooks(): WebhooksService
    {
        return app(WebhooksService::class);
    }

    /** @param array<string, mixed> $p */
    public function applyRemotePayment(array $p): void
    {
        $this->webhooks()->ingest(['scope' => 'PLATFORM', 'provider' => 'ASAAS_RECONCILE', 'payload' => TenantAsaasService::simulatedPayload('PAYMENT_UPDATED', $p, 'evt_sub_sync')], ['inline' => 'await']);
        $status = ! empty($p['deleted']) ? 'CANCELED' : B::mapRemoteStatus($p['status'] ?? null);
        if ($status && $status !== 'PENDING') {
            $this->webhooks()->ingest(['scope' => 'PLATFORM', 'provider' => 'ASAAS_RECONCILE', 'payload' => TenantAsaasService::simulatedPayload(B::eventForStatus($status), $p, 'evt_sub_sync')], ['inline' => 'await']);
        }
    }

    /** O id (assinatura ou cobrança) existe na conta do gateway: `sim_…` só no simulado; os demais, só com a chave real. */
    public static function inEnvironment(?AsaasGateway $gw, ?string $id): bool
    {
        return $gw !== null && Js::truthy($id) && AsaasService::sameEnvironment($gw, (string) $id);
    }

    /** Emissão pedida e sem resposta, mesmo com o id da recorrência antiga ainda gravado (reativação de cancelada). */
    public static function issuing(Subscription $s): bool
    {
        return in_array($s->asaasStatus ?? '', ['ISSUING', 'VERIFYING'], true);
    }

    /**
     * A recorrência foi pedida e o Orvya ainda não guardou o id dela. Na contratação pendente, ACTIVE sem id é o aviso do
     * provedor que chegou antes da resposta da criação: a recorrência existe lá. Fora dela, é o aviso atrasado de uma
     * contratação de que a pessoa já desistiu.
     */
    public static function issuancePending(Subscription $s): bool
    {
        return self::issuing($s) || ($s->status === 'PENDING_PAYMENT' && $s->asaasStatus === 'ACTIVE' && ! Js::truthy($s->asaasSubscriptionId));
    }

    /** A consulta que não acha a emissão só é conclusiva depois do prazo. Sem registro do início, a emissão é antiga. */
    public static function issuanceExpired(?Carbon $startedAt): bool
    {
        return ! $startedAt || $startedAt->lte(Carbon::now()->subMinutes(self::ISSUANCE_WAIT_MINUTES));
    }

    /** @param array<string, mixed> $c @return array<string, mixed> */
    private function customerPayload(array $c, string $tenantId, bool $notify): array
    {
        return [
            'name' => $c['name'] ?? null,
            'cpfCnpj' => $c['cpfCnpj'] ?? null,
            'email' => $c['email'] ?? null,
            'mobilePhone' => Js::truthy($c['phone'] ?? null) ? preg_replace('/\D/', '', $c['phone']) : null,
            'postalCode' => Js::truthy($c['postalCode'] ?? null) ? preg_replace('/\D/', '', $c['postalCode']) : null,
            'address' => $c['address'] ?? null,
            'addressNumber' => $c['addressNumber'] ?? null,
            'complement' => $c['complement'] ?? null,
            'province' => $c['province'] ?? null,
            'externalReference' => $tenantId,
            'notificationDisabled' => ! $notify,
        ];
    }

    /** @param array<string, mixed> $customer */
    public function ensureCustomer(mixed $gw, Subscription $s, array $customer): string
    {
        $bg = $this->lookup->billingGeneral();
        $payload = $this->customerPayload($customer, $s->tenantId, (bool) $bg['asaasNotifyPayer']);
        // Cliente gravado em outro ambiente (ex.: `sim_cus_…` depois de conectar a chave real) ou removido no Asaas:
        // cria outro na conta atual em vez de travar a contratação com "Registro não encontrado".
        if (Js::truthy($s->asaasCustomerId) && AsaasService::sameEnvironment($gw, $s->asaasCustomerId)) {
            try {
                $gw->updateCustomer($s->asaasCustomerId, $payload);

                return $s->asaasCustomerId;
            } catch (AppError $e) {
                if ($e->status !== 404) {
                    throw $e;
                }
            }
        }

        return (string) B::arr($gw->createCustomer($payload))['id'];
    }

    /**
     * Cria assinatura no Asaas e devolve a 1ª fatura (doc 06 §A.5.1).
     *
     * @return array{remote: array<string, mixed>, first: ?PlatformInvoice}
     */
    public function createRemoteSubscription(mixed $gw, Subscription $s, Plan $plan, string $cycle, string $billingType, string $customerId, float $value, ?string $nextDueDate = null): array
    {
        $bg = $this->lookup->billingGeneral();
        $due = $nextDueDate ?? B::addDaysIso(B::todaySP(), $bg['firstDueDays']);
        $remote = B::arr($gw->findSubscriptionByExternalReference("sub:{$s->id}"));
        if (! $remote && self::issuancePending($s) && ! self::issuanceExpired($s->lastAsaasOpAt)) {
            throw Errors::conflict('ISSUANCE_VERIFYING', 'Ainda estamos confirmando com o provedor de pagamentos se a sua fatura foi gerada. Aguarde alguns minutos e tente de novo.');
        }
        if (! $remote) {
            Subscription::admin()->where('id', $s->id)->update(['asaasStatus' => 'ISSUING', 'lastAsaasOpAt' => Carbon::now(), 'updatedAt' => Carbon::now()]);
            try {
                $remote = B::arr($gw->createSubscription([
                    'customer' => $customerId,
                    'billingType' => B::hostedBillingType($billingType),
                    'value' => $value,
                    'nextDueDate' => $due,
                    'cycle' => $cycle,
                    'description' => SubscriptionRows::description($plan, $cycle),
                    'externalReference' => "sub:{$s->id}",
                    'fine' => ['value' => $bg['fine']],
                    'interest' => ['value' => $bg['interest']],
                ]));
            } catch (Throwable $e) {
                Subscription::admin()->where('id', $s->id)->update(['asaasStatus' => B::uncertain($e) ? 'VERIFYING' : 'ISSUANCE_FAILED', 'lastAsaasOpAt' => Carbon::now(), 'updatedAt' => Carbon::now()]);
                throw $e;
            }
        }
        $remoteValue = (float) Js::number($remote['value'] ?? null);
        if (($remote['customer'] ?? null) !== $customerId || ($remote['cycle'] ?? null) !== $cycle || ! is_finite($remoteValue) || abs($remoteValue - $value) > 0.004) {
            if (($remote['customer'] ?? null) === $customerId) {
                // Recorrência esquecida deste escritório: com a marca, desistir da contratação a encontra e a remove.
                Subscription::admin()->where('id', $s->id)->update(['asaasStatus' => 'VERIFYING', 'lastAsaasOpAt' => Carbon::now(), 'updatedAt' => Carbon::now()]);
            }
            throw Errors::conflict('REMOTE_SUBSCRIPTION_MISMATCH', 'Já existe no provedor de pagamentos uma assinatura deste escritório com outro valor ou ciclo. Desista desta contratação e contrate o plano de novo.');
        }
        // Grava antes de listar as cobranças: uma consulta que falha nunca pode causar um segundo POST na retomada.
        Subscription::admin()->where('id', $s->id)->update(['asaasSubscriptionId' => $remote['id'], 'asaasStatus' => $remote['status'] ?? null, 'lastAsaasOpAt' => Carbon::now(), 'updatedAt' => Carbon::now()]);
        try {
            $payments = B::arrList($gw->subscriptionPayments($remote['id']));
        } catch (Throwable) {
            $payments = [];
        }
        $first = null;
        foreach ($payments as $p) {
            $inv = $this->invoices->upsertInvoiceFromPayment(['id' => $s->id, 'tenantId' => $s->tenantId, 'cycle' => $cycle], $p, 'SUBSCRIPTION', SubscriptionRows::description($plan, $cycle));
            if (($p['status'] ?? null) !== 'PENDING') {
                $this->applyRemotePayment($p);
            }
            if (! $first && B::isOpen($inv->status)) {
                $first = $inv;
            }
        }

        return ['remote' => $remote, 'first' => $first];
    }

    public function recoverIssuingSubscription(Subscription $s, mixed $gw): Subscription
    {
        if (! self::issuancePending($s)) {
            return $s;
        }
        $remote = B::arr($gw->findSubscriptionByExternalReference("sub:{$s->id}"));
        if (! $remote) {
            if (! self::issuanceExpired($s->lastAsaasOpAt)) {
                throw Errors::conflict('ISSUANCE_VERIFYING', 'Ainda estamos confirmando com o provedor de pagamentos se a sua fatura foi gerada. Aguarde alguns minutos antes de cancelar ou iniciar outra contratação.');
            }
            // O provedor respondeu que ela não existe e nada mais está a caminho: a emissão não aconteceu.
            SubscriptionRows::saveSub($s->id, ['asaasStatus' => 'ISSUANCE_FAILED']);

            return $this->lookup->load($s->tenantId);
        }
        if (Js::truthy($remote['customer'] ?? null) && Js::truthy($s->asaasCustomerId) && $remote['customer'] !== $s->asaasCustomerId) {
            throw Errors::conflict('SUBSCRIPTION_OWNER_MISMATCH', 'A assinatura encontrada pertence a outra conta de cobrança.');
        }
        SubscriptionRows::saveSub($s->id, ['asaasSubscriptionId' => $remote['id'], 'asaasStatus' => $remote['status'] ?? null]);

        return $this->lookup->load($s->tenantId);
    }

    /**
     * A assinatura existe no provedor e nenhuma renovação está em análise: conferido antes de emitir o ajuste e de novo
     * ao alterar o valor.
     *
     * @return array{0: array<string, mixed>, 1: list<array<string, mixed>>} assinatura e cobranças no provedor
     */
    public function assertChangeable(mixed $gw, Subscription $s, ?string $from = null): array
    {
        $from ??= B::isoOf($s->currentPeriodEnd) ?? B::todaySP();
        if (! self::inEnvironment($gw, $s->asaasSubscriptionId)) {
            throw Errors::conflict('BILLING_ENVIRONMENT_MISMATCH', 'Esta assinatura foi emitida em outro ambiente de cobrança. Fale com o suporte para regularizar a cobrança antes de alterar o plano.');
        }
        $remote = B::arr($gw->getSubscription($s->asaasSubscriptionId));
        if (! $remote || ! empty($remote['deleted'])) {
            throw Errors::conflict('REMOTE_SUBSCRIPTION_MISSING', 'A assinatura não foi encontrada no provedor de pagamentos. Fale com o suporte para regularizar a cobrança antes de alterar o plano.');
        }
        $payments = B::arrList($gw->subscriptionPayments($s->asaasSubscriptionId));
        foreach ($payments as $p) {
            if (strcmp((string) $p['dueDate'], $from) >= 0 && ($p['status'] ?? null) === 'AWAITING_RISK_ANALYSIS') {
                throw Errors::conflict('PAYMENT_IN_ANALYSIS', 'Há um pagamento de renovação em análise. Aguarde a confirmação antes de alterar o plano.');
            }
        }

        return [$remote, $payments];
    }

    /** Altera a recorrência aberta e somente as cobranças da próxima renovação. */
    public function updateRemoteValue(mixed $gw, Subscription $s, float $value, string $cycle, Plan $plan, ?string $boundary = null, bool $resetPeriod = false): void
    {
        $boundary ??= B::isoOf($s->currentPeriodEnd) ?? B::todaySP();
        if (! Js::truthy($s->asaasSubscriptionId)) {
            return;
        }
        $from = $resetPeriod ? (B::isoOf($s->currentPeriodEnd) ?? B::todaySP()) : $boundary;
        [$remote, $payments] = $this->assertChangeable($gw, $s, $from);
        $future = array_values(array_filter($payments, static fn ($p) => empty($p['deleted']) && strcmp((string) $p['dueDate'], $from) >= 0 && in_array($p['status'] ?? null, ['PENDING', 'OVERDUE'], true)));
        $keep = array_values(array_filter($future, static fn ($p) => $value > 0 && (! $resetPeriod || strcmp((string) $p['dueDate'], $boundary) >= 0)));
        $keepIds = array_column($keep, 'id');
        $billingType = B::hostedBillingType($s->billingType);
        // Legado CREDIT_CARD: mude a forma separadamente antes de enviar valor/vencimento.
        if (($remote['billingType'] ?? null) === 'CREDIT_CARD') {
            $gw->updateSubscription($remote['id'], ['billingType' => 'UNDEFINED', 'updatePendingPayments' => false]);
        }
        // Recorrência parada há tempos (plano gratuito, por exemplo) tem o fim do período no passado: a cobrança recomeça hoje.
        $next = $keep !== [] ? B::isoOf(B::addCycle(B::dateOf(max(array_column($keep, 'dueDate'))), $cycle)) : max($boundary, B::todaySP());
        $payload = ['billingType' => $billingType];
        if ($value > 0) {
            $payload += ['value' => $value, 'cycle' => $cycle, 'description' => SubscriptionRows::description($plan, $cycle), 'status' => 'ACTIVE'];
            if ($cycle !== ($remote['cycle'] ?? null) || $resetPeriod || ($remote['status'] ?? null) !== 'ACTIVE') {
                $payload['nextDueDate'] = $next;
            }
        } else {
            $payload['status'] = 'INACTIVE';
        }
        $touched = [];
        try {
            $changed = B::arr($gw->updateSubscription($remote['id'], $payload + ['updatePendingPayments' => false])) ?? [];
            $changedValue = (float) Js::number($changed['value'] ?? null);
            if ($value > 0 && (! is_finite($changedValue) || abs($changedValue - $value) > 0.004 || ($changed['cycle'] ?? null) !== $cycle || ($changed['billingType'] ?? null) === 'CREDIT_CARD')) {
                throw Errors::upstream('O provedor de pagamentos não confirmou as novas condições da assinatura. Tente de novo em alguns minutos; se continuar, fale com o suporte.');
            }
            foreach ($future as $p) {
                $open = PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->whereIn('status', ['PENDING', 'OVERDUE']);
                if (! in_array($p['id'], $keepIds, true)) {
                    $gw->deletePayment($p['id']);
                    $open->update(['status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'updatedAt' => Carbon::now()]);
                } else {
                    $touched[] = $p + ['local' => (clone $open)->first(['cycle', 'description'])];
                    $updated = B::arr($gw->updatePayment($p['id'], ['value' => $value, 'billingType' => $billingType, 'description' => SubscriptionRows::description($plan, $cycle)]));
                    $this->invoices->upsertInvoiceFromPayment(['id' => $s->id, 'tenantId' => $s->tenantId, 'cycle' => $cycle], $updated);
                    $open->update(['cycle' => $cycle, 'description' => SubscriptionRows::description($plan, $cycle), 'updatedAt' => Carbon::now()]);
                }
            }
            // O plano gratuito agendado passou a valer: não há mais o que cobrar, e voltar a pagar é uma contratação nova.
            if ($value <= 0 && $s->pendingPlanId === $plan->id && $s->pendingChangeAt?->lte(Carbon::now())) {
                $gw->deleteSubscription($remote['id']);
                SubscriptionRows::saveSub($s->id, ['asaasSubscriptionId' => null, 'asaasStatus' => null]);
            }
        } catch (Throwable $e) {
            $this->restoreRemote($gw, $s, array_intersect_key($remote, $payload + ['id' => true]), $touched);
            throw $e;
        }
    }

    /**
     * A alteração parou no meio e o plano não mudou: a recorrência e as cobranças voltam às condições anteriores, para a
     * próxima renovação não sair com o valor de uma mudança que não valeu.
     *
     * @param  array<string, mixed>  $remote
     * @param  list<array<string, mixed>>  $payments
     */
    private function restoreRemote(mixed $gw, Subscription $s, array $remote, array $payments): void
    {
        try {
            $gw->updateSubscription($remote['id'], ['billingType' => B::hostedBillingType($remote['billingType'] ?? null), 'updatePendingPayments' => false] + array_diff_key($remote, ['id' => true]));
            foreach ($payments as $p) {
                $restored = B::arr($gw->updatePayment($p['id'], ['value' => $p['value'], 'billingType' => B::hostedBillingType($p['billingType'] ?? null), 'description' => $p['description'] ?? null]));
                $this->invoices->upsertInvoiceFromPayment($s, $restored);
                if ($p['local']) {
                    PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->whereIn('status', ['PENDING', 'OVERDUE'])->update($p['local']->only(['cycle', 'description']) + ['updatedAt' => Carbon::now()]);
                }
            }
        } catch (Throwable $e) {
            Log::error("Assinatura {$s->id}: a mudança falhou e as condições anteriores não voltaram ao provedor. Confira o valor da recorrência. ".$e->getMessage());
        }
    }
}
