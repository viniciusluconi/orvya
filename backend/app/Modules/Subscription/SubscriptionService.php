<?php

namespace App\Modules\Subscription;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Shared\Money;
use App\Core\Shared\Origin;
use App\Core\Support\Js;
use App\Models\AuditLog;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Modules\Asaas\AsaasGateway;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Coupons\CouponsService;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Tenants\PlanLimitsService;
use ArrayObject;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Assinatura da plataforma (doc 06 §A.4–A.5): contratação, troca de plano, cancelamento, reativação e crons.
 *
 * O gateway (`App\Modules\Asaas`) é resolvido só quando uma operação fala com o provedor. Cobranças e assinaturas
 * remotas circulam como arrays associativos com as chaves do Asaas.
 */
class SubscriptionService
{
    public const BILLING_DEFAULTS = ['firstDueDays' => 1, 'minProrationValue' => 5, 'trialFallbackPlanCode' => null, 'sendInvoiceEmails' => true, 'asaasNotifyPayer' => false, 'fine' => 2, 'interest' => 1];

    private const TENANT_COLUMNS = 'tenant:id,name,status,document,email,trialEndsAt,deletedAt,suspendedReason';

    private const PENDING_CLEAR = ['pendingPlanId' => null, 'pendingCycle' => null, 'pendingChangeAt' => null, 'pendingPrice' => null, 'pendingCustomPrice' => null];

    /** Tentativas de pagamento com cartão por escritório ([máximo, janela em segundos]): barra testes de cartões sem atrapalhar quem erra a digitação. */
    private const CARD_ATTEMPTS = [[5, 900], [20, 86400]];

    /** Segundos em que uma tentativa com cartão sem resposta conclusiva bloqueia outra na mesma fatura. */
    private const CARD_VERIFY_TTL = 120;

    public function __construct(
        private AuditService $audit,
        private SettingsService $settings,
        private PlanLimitsService $limits,
        private TenantLifecycleService $lifecycle,
        private CouponsService $coupons,
    ) {}

    private function asaas(): AsaasService
    {
        return app(AsaasService::class);
    }

    private function webhooks(): WebhooksService
    {
        return app(WebhooksService::class);
    }

    private static function iso(?Carbon $d): ?string
    {
        return $d ? Js::isoFromMs($d->getTimestampMs()) : null;
    }

    /** Marca `planVersion: { increment: 1 }` nos dados de `saveSub`. */
    private static function planVersionUp(): mixed
    {
        return Database::raw('"planVersion" + 1');
    }

    /**
     * `subscription.update` do original: grava pelo model (casts de JSON, decimais e datas) e aplica o incremento
     * atômico de `planVersion` quando pedido. Chamar dentro de `Db::adminTx` quando o original usa a transação.
     *
     * @param  array<string, mixed>  $data
     */
    private static function saveSub(string $id, array $data): void
    {
        $bump = array_key_exists('planVersion', $data);
        unset($data['planVersion']);
        Subscription::admin()->findOrFail($id)->update($data);
        if ($bump) {
            Subscription::admin()->where('id', $id)->increment('planVersion');
        }
    }

    /** @return array<string, mixed> */
    public static function invoiceView(PlatformInvoice $i, ?string $mode = null, mixed $tenant = null): array
    {
        return [
            'id' => $i->id,
            'tenant' => $tenant ? ['id' => B::g($tenant, 'id'), 'name' => B::g($tenant, 'name')] : null,
            'tenantId' => $i->tenantId,
            'subscriptionId' => $i->subscriptionId,
            'kind' => $i->kind,
            'description' => $i->description,
            'value' => B::money2($i->value),
            'netValue' => B::money2($i->netValue),
            'refundedValue' => B::money2($i->refundedValue),
            'dueDate' => $i->dueDate,
            'status' => $i->status,
            'billingType' => $i->billingType,
            'paidAt' => $i->paidAt,
            'asaasPaymentId' => $i->asaasPaymentId,
            'invoiceUrl' => $i->invoiceUrl,
            'bankSlipUrl' => $i->bankSlipUrl,
            'identificationField' => $i->identificationField,
            'failureReason' => $i->failureReason,
            'viewedAt' => $i->viewedAt,
            'canceledAt' => $i->canceledAt,
            'createdAt' => $i->createdAt,
            'simulated' => str_starts_with((string) ($i->asaasPaymentId ?? ''), 'sim_'),
            'issuanceStatus' => Js::truthy($i->asaasPaymentId) ? 'ISSUED' : ($i->status === 'CANCELED' ? 'FAILED' : 'VERIFYING'),
        ];
    }

    /** @return array{firstDueDays: int|float, minProrationValue: int|float, trialFallbackPlanCode: ?string, sendInvoiceEmails: bool, asaasNotifyPayer: bool, fine: int|float, interest: int|float} */
    public function billingGeneral(): array
    {
        $saved = $this->settings->get('billing.general', []);

        return array_merge(self::BILLING_DEFAULTS, is_array($saved) ? $saved : []);
    }

    public function load(string $tenantId): Subscription
    {
        $s = Subscription::admin()->with(['plan.prices', self::TENANT_COLUMNS])->where('tenantId', $tenantId)->first();
        if (! $s) {
            throw Errors::notFound('Assinatura não encontrada.', 'SUBSCRIPTION_NOT_FOUND');
        }

        return $s;
    }

    public function loadById(string $id): Subscription
    {
        $tenantId = Subscription::admin()->where('id', $id)->value('tenantId');
        if (! $tenantId) {
            throw Errors::notFound('Assinatura não encontrada.', 'SUBSCRIPTION_NOT_FOUND');
        }

        return $this->load($tenantId);
    }

    /** @param array{requirePublic?: bool, allowArchivedId?: ?string} $opts */
    private function plan(string $code, array $opts = []): Plan
    {
        $p = Plan::admin()->with('prices')->where('code', $code)->first();
        if (! $p || (! $p->isActive && $p->id !== ($opts['allowArchivedId'] ?? null)) || (! empty($opts['requirePublic']) && ! $p->isPublic)) {
            throw Errors::field('planCode', 'Selecione um plano.');
        }

        return $p;
    }

    /** @return array<string, mixed> */
    public function subscriptionView(Subscription $s): array
    {
        $pending = Js::truthy($s->pendingPlanId) ? Plan::admin()->where('id', $s->pendingPlanId)->first(['code', 'name']) : null;

        return [
            'id' => $s->id,
            'tenantId' => $s->tenantId,
            'status' => $s->status,
            'cycle' => $s->cycle,
            'billingType' => $s->billingType,
            'isComplimentary' => $s->isComplimentary,
            'customPrice' => B::money2($s->customPrice),
            'contractedPrice' => B::money2($s->contractedPrice),
            'value' => B::money2(B::subscriptionValue($s, $s->plan)),
            'monthlyValue' => B::money2(B::monthlyValue($s, $s->plan)),
            'currentPeriodStart' => $s->currentPeriodStart,
            'currentPeriodEnd' => $s->currentPeriodEnd,
            'cancelAt' => $s->cancelAt,
            'canceledAt' => $s->canceledAt,
            'cancelReason' => $s->cancelReason,
            'pendingPlan' => $pending ? ['code' => $pending->code, 'name' => $pending->name] : null,
            'pendingCycle' => $s->pendingCycle,
            'pendingChangeAt' => $s->pendingChangeAt,
            'pendingPrice' => B::money2($s->pendingPrice),
            'asaasCustomerId' => $s->asaasCustomerId,
            'asaasSubscriptionId' => $s->asaasSubscriptionId,
            'asaasStatus' => $s->asaasStatus,
            'dunningStage' => $s->dunningStage,
            'pastDueSince' => $s->pastDueSince,
            'billingCustomer' => $s->billingCustomer,
            'plan' => ['id' => $s->plan->id, 'code' => $s->plan->code, 'name' => $s->plan->name],
        ];
    }

    /** GET /subscription (admin do escritório). */
    public function current(?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();
        $s = $this->load($tenantId);
        $t = Tenant::admin()->findOrFail($tenantId);
        $summary = $this->limits->summary($tenantId);
        $mode = $this->asaas()->platformConfig()['mode'];
        // Os pedidos de créditos de IA têm a própria tela (Configurações › Créditos de IA) e não são a fatura do plano.
        $open = PlatformInvoice::admin()->where('tenantId', $tenantId)->where('kind', '!=', 'AI_CREDITS')->whereIn('status', B::OPEN_STATUSES)->orderBy('dueDate')->get();
        $daysLeft = $t->trialEndsAt ? max(0, (int) ceil(($t->trialEndsAt->getTimestampMs() - Js::now()) / 86400000)) : null;
        $overdue = $open->firstWhere('status', 'OVERDUE');

        return [
            'mode' => $mode,
            // A fatura pode ser paga com cartão aqui mesmo (POST /subscription/invoices/:id/card), sem a página do Asaas.
            'cardInApp' => true,
            'tenant' => [
                'id' => $t->id,
                'name' => $t->name,
                'document' => $t->document,
                'email' => $t->email,
                'status' => $t->status,
                'trialEndsAt' => $t->trialEndsAt,
                'trialDaysLeft' => $t->status === 'TRIAL' ? $daysLeft : null,
                'readOnly' => $t->status === 'SUSPENDED' || $t->status === 'CANCELED' || ($t->status === 'TRIAL' && $t->trialEndsAt && $t->trialEndsAt->lt(Carbon::now())),
                'suspendedReason' => $t->suspendedReason,
            ],
            'subscription' => $this->subscriptionView($s),
            'limits' => $summary['limits'],
            'usage' => $summary['usage'],
            'openInvoice' => $open->first() ? self::invoiceView($open->first(), $mode) : null,
            'overdueInvoice' => $overdue ? self::invoiceView($overdue, $mode) : null,
        ];
    }

    public function invoices(?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();
        $mode = $this->asaas()->platformConfig()['mode'];

        return PlatformInvoice::admin()->where('tenantId', $tenantId)->orderBy('dueDate', 'desc')->orderBy('createdAt', 'desc')->limit(200)->get()
            ->map(static fn (PlatformInvoice $i) => self::invoiceView($i, $mode))->all();
    }

    public function invoicePix(string $invoiceId, ?string $tenantId = null): mixed
    {
        $inv = PlatformInvoice::admin()->find($invoiceId);
        if (! $inv || ($tenantId && $inv->tenantId !== $tenantId)) {
            throw Errors::notFound('Fatura não encontrada.');
        }
        if (! in_array($inv->status, ['PENDING', 'OVERDUE'], true)) {
            throw Errors::conflict('INVOICE_NOT_PAYABLE', 'Esta fatura não está disponível para um novo pagamento.');
        }
        if (! Js::truthy($inv->asaasPaymentId) || ! in_array($inv->billingType, ['PIX', 'UNDEFINED', null], true)) {
            throw Errors::conflict('NOT_PIX', 'Esta fatura não aceita PIX.');
        }
        $cacheKey = "asaas:pix:{$inv->asaasPaymentId}:".B::money2($inv->value).':'.B::isoOf($inv->dueDate);
        $redis = Redis::connection();
        $cached = $redis->get($cacheKey);
        if ($cached) {
            $value = json_decode($cached, true);
            if (empty($value['expirationDate']) || Carbon::parse($value['expirationDate'])->getTimestampMs() > Js::now()) {
                return $value;
            }
            $redis->del($cacheKey);
        }
        // Fatura de outro ambiente (`sim_…` × real): 409 claro, em vez de um PIX fictício ou de "indisponível".
        $pix = B::arr($this->asaas()->platform($inv->asaasPaymentId)->pixQrCode($inv->asaasPaymentId));
        if (! $pix) {
            throw Errors::upstream('PIX indisponível para esta fatura.');
        }
        $ttl = ! empty($pix['expirationDate']) ? min(3600, (int) floor((Carbon::parse($pix['expirationDate'])->getTimestampMs() - Js::now()) / 1000)) : 3600;
        if ($ttl > 0) {
            $redis->set($cacheKey, json_encode($pix, Controller::JSON_FLAGS), 'EX', $ttl);
        }

        return $pix;
    }

    /**
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    public function withLock(string $tenantId, callable $fn): mixed
    {
        $key = "lock:subscription:$tenantId";
        $token = bin2hex(random_bytes(24));
        $ok = Redis::connection()->set($key, $token, 'EX', 300, 'NX');
        if (! $ok) {
            throw Errors::conflict('SUBSCRIPTION_BUSY', 'Já existe uma operação de assinatura em andamento. Aguarde alguns segundos.');
        }
        try {
            return $fn();
        } finally {
            // Redis fora: o lock expira no TTL; a falha ao soltar não pode mascarar o resultado.
            try {
                Redis::connection()->eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, $key, $token);
            } catch (Throwable) {
            }
        }
    }

    private function description(mixed $plan, ?string $cycle): string
    {
        return 'Orvya — Plano '.B::g($plan, 'name').' ('.(B::CYCLE_LABEL[$cycle] ?? '').')';
    }

    /** @param array<string, mixed> $p */
    private function applyRemotePayment(array $p): void
    {
        $this->webhooks()->ingest(['scope' => 'PLATFORM', 'provider' => 'ASAAS_RECONCILE', 'payload' => TenantAsaasService::simulatedPayload('PAYMENT_UPDATED', $p, 'evt_sub_sync')], ['inline' => 'await']);
        $status = ! empty($p['deleted']) ? 'CANCELED' : B::mapRemoteStatus($p['status'] ?? null);
        if ($status && $status !== 'PENDING') {
            $this->webhooks()->ingest(['scope' => 'PLATFORM', 'provider' => 'ASAAS_RECONCILE', 'payload' => TenantAsaasService::simulatedPayload(B::eventForStatus($status), $p, 'evt_sub_sync')], ['inline' => 'await']);
        }
    }

    /**
     * Grava/atualiza a PlatformInvoice a partir de uma cobrança do Asaas (idempotente por asaasPaymentId).
     * Usa a conexão administrativa: dentro de `Db::adminTx` participa da transação de quem chama.
     *
     * @param  Subscription|array{id: string, tenantId: string, cycle?: ?string}  $sub
     * @param  array<string, mixed>  $p
     */
    public function upsertInvoiceFromPayment(Subscription|array $sub, array $p, ?string $kind = null, ?string $description = null): PlatformInvoice
    {
        $kind ??= 'SUBSCRIPTION';
        $subId = B::g($sub, 'id');
        $subTenant = B::g($sub, 'tenantId');
        $net = $p['netValue'] ?? null;
        $data = [
            'value' => B::fixed2($p['value'] ?? null),
            'netValue' => $net !== null ? B::fixed2($net) : null,
            'dueDate' => B::dateOf((string) $p['dueDate']),
            'billingType' => $p['billingType'] ?? null,
            'invoiceUrl' => $p['invoiceUrl'] ?? null,
            'bankSlipUrl' => $p['bankSlipUrl'] ?? null,
        ];
        $ref = (string) ($p['externalReference'] ?? '');
        $existing = PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->first()
            ?? (str_starts_with($ref, 'inv:') ? PlatformInvoice::admin()->find(substr($ref, 4)) : null);
        if ($existing) {
            if ($existing->subscriptionId !== $subId || $existing->tenantId !== $subTenant) {
                throw Errors::conflict('INVOICE_OWNER_MISMATCH', 'A cobrança pertence a outra assinatura.');
            }
            if (B::isPaid($existing->status)) {
                return $existing;
            }
            $slipChanged = B::fixed2($existing->value) !== $data['value'] || B::ms($existing->dueDate) !== B::ms($data['dueDate']) || $existing->asaasPaymentId !== $p['id'];
            $existing->update($data + ['asaasPaymentId' => $p['id']] + ($slipChanged ? ['identificationField' => null] : []));

            return $existing;
        }

        return PlatformInvoice::admin()->create($data + [
            'subscriptionId' => $subId, 'tenantId' => $subTenant, 'kind' => $kind, 'cycle' => $kind === 'SUBSCRIPTION' ? B::g($sub, 'cycle') : null,
            'description' => $description ?? ($p['description'] ?? null), 'asaasPaymentId' => $p['id'], 'status' => 'PENDING',
        ]);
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

    /** O id (assinatura ou cobrança) existe na conta do gateway: `sim_…` só no simulado; os demais, só com a chave real. */
    private static function inEnvironment(?AsaasGateway $gw, ?string $id): bool
    {
        return $gw !== null && Js::truthy($id) && AsaasService::sameEnvironment($gw, (string) $id);
    }

    /** @param array<string, mixed> $customer */
    private function ensureCustomer(mixed $gw, Subscription $s, array $customer): string
    {
        $bg = $this->billingGeneral();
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
    private function createRemoteSubscription(mixed $gw, Subscription $s, Plan $plan, string $cycle, string $billingType, string $customerId, float $value, ?string $nextDueDate = null): array
    {
        $bg = $this->billingGeneral();
        $due = $nextDueDate ?? B::addDaysIso(B::todaySP(), $bg['firstDueDays']);
        $remote = B::arr($gw->findSubscriptionByExternalReference("sub:{$s->id}"));
        if (! $remote && in_array($s->asaasStatus ?? '', ['ISSUING', 'VERIFYING'], true)) {
            throw Errors::conflict('ISSUANCE_VERIFYING', 'Emissão em verificação. Use Verificar emissão; não crie outra contratação.');
        }
        if (! $remote) {
            Subscription::admin()->where('id', $s->id)->update(['asaasStatus' => 'ISSUING', 'updatedAt' => Carbon::now()]);
            try {
                $remote = B::arr($gw->createSubscription([
                    'customer' => $customerId,
                    'billingType' => B::hostedBillingType($billingType),
                    'value' => $value,
                    'nextDueDate' => $due,
                    'cycle' => $cycle,
                    'description' => $this->description($plan, $cycle),
                    'externalReference' => "sub:{$s->id}",
                    'fine' => ['value' => $bg['fine']],
                    'interest' => ['value' => $bg['interest']],
                ]));
            } catch (Throwable $e) {
                Subscription::admin()->where('id', $s->id)->update(['asaasStatus' => B::uncertain($e) ? 'VERIFYING' : 'ISSUANCE_FAILED', 'updatedAt' => Carbon::now()]);
                throw $e;
            }
        }
        $remoteValue = (float) Js::number($remote['value'] ?? null);
        if (($remote['customer'] ?? null) !== $customerId || ($remote['cycle'] ?? null) !== $cycle || ! is_finite($remoteValue) || abs($remoteValue - $value) > 0.004) {
            throw Errors::conflict('REMOTE_SUBSCRIPTION_MISMATCH', 'Já existe uma assinatura no Asaas com condições diferentes. Sincronize a cobrança antes de continuar.');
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
            $inv = $this->upsertInvoiceFromPayment(['id' => $s->id, 'tenantId' => $s->tenantId, 'cycle' => $cycle], $p, 'SUBSCRIPTION', $this->description($plan, $cycle));
            if (($p['status'] ?? null) !== 'PENDING') {
                $this->applyRemotePayment($p);
            }
            if (! $first && B::isOpen($inv->status)) {
                $first = $inv;
            }
        }

        return ['remote' => $remote, 'first' => $first];
    }

    /** O preço negociado vale para o plano e o ciclo em que foi acordado, não para outra contratação. */
    private function keepsNegotiatedPrice(Subscription $s, Plan $plan, string $cycle): bool
    {
        return $s->customPrice !== null && $s->planId === $plan->id && $s->cycle === $cycle;
    }

    private function checkoutPrice(Subscription $s, Plan $plan, string $cycle): ?float
    {
        return $this->keepsNegotiatedPrice($s, $plan, $cycle) ? (float) Js::number($s->customPrice) : B::planPrice($plan, $cycle);
    }

    /**
     * Cupom da contratação nova: quem já tem preço negociado ou uma contratação em aberto mantém essas condições.
     *
     * @return array<string, mixed>|null
     */
    private function couponQuote(?string $code, Subscription $s, Plan $plan, string $cycle, float $price): ?array
    {
        if (! Js::truthy($code) || $s->status === 'PENDING_PAYMENT') {
            return null;
        }
        if ($this->keepsNegotiatedPrice($s, $plan, $cycle)) {
            throw Errors::field('couponCode', 'Esta assinatura já tem um valor negociado e não aceita cupom.');
        }

        return $this->coupons->quote($code, ['tenantId' => $s->tenantId, 'planCode' => $plan->code, 'cycle' => $cycle, 'price' => $price]);
    }

    /** @param array<string, mixed> $payload */
    private static function token(array $payload): string
    {
        return hash('sha256', json_encode($payload, Controller::JSON_FLAGS | JSON_PRESERVE_ZERO_FRACTION));
    }

    /**
     * Prévia sem efeitos financeiros; o token vincula valores, vencimento e ambiente à conta.
     *
     * @param  array{planCode: string, cycle: string, couponCode?: ?string}  $input
     */
    public function previewCheckout(array $input, ?string $tenantId = null, string $actor = 'TENANT'): array
    {
        $tenantId ??= Ctx::tenantId();
        $s = $this->load($tenantId);
        if ($s->tenant->deletedAt) {
            throw Errors::notFound('Escritório não encontrado.');
        }
        $cycle = $input['cycle'];
        $plan = $this->plan($input['planCode'], ['requirePublic' => $actor === 'TENANT', 'allowArchivedId' => $actor === 'ADMIN' && $s->status === 'PENDING_PAYMENT' ? $s->planId : null]);
        $basePrice = $s->status === 'PENDING_PAYMENT' && $s->planId === $plan->id && $s->cycle === $cycle ? B::subscriptionValue($s, $s->plan) : $this->checkoutPrice($s, $plan, $cycle);
        if ($basePrice === null) {
            throw Errors::field('cycle', 'Este plano não está disponível neste ciclo.');
        }
        $applied = $this->couponQuote($input['couponCode'] ?? null, $s, $plan, $cycle, $basePrice);
        $price = $applied['finalValue'] ?? $basePrice;
        $config = $this->billingGeneral();
        $mode = $this->asaas()->platformConfig()['mode'];
        $row = $plan->prices->firstWhere('cycle', $cycle);
        if (! $row) {
            // Preço negociado num ciclo sem linha no catálogo: o subtotal de tabela não existe. No original, 500
            // (`prices.find(...)!.value`); aqui, recusa no campo do ciclo.
            throw Errors::field('cycle', 'Este plano não tem preço de tabela neste ciclo. Escolha outro ciclo ou fale com o suporte.');
        }
        $subtotal = max($price, (float) Js::number($row->value));
        $quote = [
            'planCode' => $plan->code, 'planName' => $plan->name, 'cycle' => $cycle, 'subtotal' => B::fixed2($subtotal), 'discount' => B::fixed2(max(0, $subtotal - $price)),
            'value' => B::fixed2($price), 'dueDate' => $price > 0 ? B::addDaysIso(B::todaySP(), $config['firstDueDays']) : null, 'mode' => $mode,
            'coupon' => $applied ? ['code' => $applied['code'], 'discount' => B::fixed2($applied['discount'])] : null,
        ];

        return $quote + ['quoteToken' => self::token($quote + ['tenantId' => $tenantId, 'version' => self::iso($s->updatedAt)])];
    }

    /** @return array<string, mixed>|null */
    private static function invoiceSummary(?PlatformInvoice $first): ?array
    {
        return $first ? ['id' => $first->id, 'invoiceUrl' => $first->invoiceUrl, 'bankSlipUrl' => $first->bankSlipUrl, 'dueDate' => $first->dueDate, 'value' => B::money2($first->value)] : null;
    }

    /**
     * POST /subscription/checkout — contratação pelo admin do escritório.
     *
     * @param  array<string, mixed>  $input
     */
    public function checkout(array $input, ?string $tenantId = null, string $actor = 'TENANT'): array
    {
        $tenantId ??= Ctx::tenantId();

        return $this->withLock($tenantId, function () use ($input, $tenantId, $actor) {
            $s = $this->load($tenantId);
            $cycle = $input['cycle'];
            $customer = $input['customer'];
            if ($s->tenant->deletedAt) {
                throw Errors::notFound('Escritório não encontrado.');
            }
            if ($s->tenant->status === 'SUSPENDED' && Js::truthy($s->tenant->suspendedReason) && ! in_array($s->tenant->suspendedReason, ['DELINQUENCY', 'TRIAL_EXPIRED', 'PAYMENT_REQUIRED'], true)) {
                throw Errors::conflict('TENANT_SUSPENDED', 'O escritório está suspenso administrativamente. Fale com o suporte antes de contratar um plano.');
            }
            $plan = $this->plan($input['planCode'], ['requirePublic' => $actor === 'TENANT', 'allowArchivedId' => $actor === 'ADMIN' && $s->status === 'PENDING_PAYMENT' ? $s->planId : null]);
            // Retoma a mesma contratação depois de timeout/reenvio, sem criar outra assinatura ou cobrança.
            if ($s->status === 'PENDING_PAYMENT') {
                if ($s->planId !== $plan->id || $s->cycle !== $cycle) {
                    throw Errors::conflict('CHECKOUT_PENDING', 'Há uma contratação aguardando pagamento. Acesse sua assinatura para pagar ou cancelar antes de escolher outro plano.');
                }
                if (Js::truthy($s->asaasSubscriptionId)) {
                    $gw = $this->asaas()->platform();
                    if (! AsaasService::sameEnvironment($gw, $s->asaasSubscriptionId)) {
                        // Emitida em outro ambiente (ex.: `sim_sub_…` antes da chave real): não existe nesta conta do Asaas.
                        throw Errors::conflict('BILLING_ENVIRONMENT_MISMATCH', 'Esta contratação foi emitida em outro ambiente de cobrança e não pode ser retomada. Desista dela e contrate o plano de novo.');
                    }
                    foreach (B::arrList($gw->subscriptionPayments($s->asaasSubscriptionId)) as $p) {
                        $this->upsertInvoiceFromPayment($s, $p);
                        if (($p['status'] ?? null) !== 'PENDING') {
                            $this->applyRemotePayment($p);
                        }
                    }
                    $first = PlatformInvoice::admin()->where('subscriptionId', $s->id)->where('kind', 'SUBSCRIPTION')->whereIn('status', B::OPEN_STATUSES)->orderBy('dueDate')->first();

                    return ['subscription' => $this->subscriptionView($this->load($tenantId)), 'invoice' => self::invoiceSummary($first), 'simulated' => $gw->mode === 'SIMULATED'];
                }
            }
            if (in_array($s->status, ['ACTIVE', 'PAST_DUE', 'SUSPENDED'], true) && ! $s->isComplimentary && Js::truthy($s->asaasSubscriptionId)) {
                throw Errors::conflict('ALREADY_SUBSCRIBED', $s->planId === $plan->id ? 'Você já assina este plano.' : 'Você já possui uma assinatura ativa. Use "Alterar plano".');
            }
            $basePrice = $s->status === 'PENDING_PAYMENT' ? B::subscriptionValue($s, $s->plan) : $this->checkoutPrice($s, $plan, $cycle);
            if ($basePrice === null) {
                throw Errors::field('cycle', 'Este plano não está disponível neste ciclo.');
            }
            $applied = $this->couponQuote($input['couponCode'] ?? null, $s, $plan, $cycle, $basePrice);
            $price = (float) ($applied['finalValue'] ?? $basePrice);
            // O acordo só acompanha a contratação do mesmo plano e ciclo. O cupom usa o mesmo campo: vale enquanto ambos forem mantidos.
            $customPrice = $applied ? B::fixed2($applied['finalValue']) : ($this->keepsNegotiatedPrice($s, $plan, $cycle) ? $s->customPrice : null);
            if ($s->status !== 'PENDING_PAYMENT' && Js::truthy($input['quoteToken'] ?? null) && $input['quoteToken'] !== $this->previewCheckout($input, $tenantId, $actor)['quoteToken']) {
                throw Errors::conflict('PREVIEW_CHANGED', 'Os valores ou as condições mudaram. Revise o resumo atualizado antes de confirmar.');
            }
            $before = ['status' => $s->status, 'planId' => $s->planId, 'cycle' => $s->cycle];
            if (! Js::truthy($s->tenant->document) || $actor === 'ADMIN') {
                Db::adminTx(function () use ($s, $tenantId, $customer, $actor) {
                    Tenant::admin()->findOrFail($tenantId)->update(['document' => $customer['cpfCnpj']] + ($actor === 'ADMIN' ? ['email' => $customer['email']] : []));
                    if ($actor === 'ADMIN' && ($s->tenant->document !== $customer['cpfCnpj'] || $s->tenant->email !== $customer['email'])) {
                        $this->audit->log([
                            'action' => 'subscription.customer.update', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId,
                            'before' => ['document' => $s->tenant->document, 'email' => $s->tenant->email], 'after' => ['document' => $customer['cpfCnpj'], 'email' => $customer['email']],
                        ]);
                    }
                });
            }

            if ($price == 0) {
                $now = Carbon::now();
                Db::adminTx(function () use ($s, $plan, $cycle, $customPrice, $customer, $tenantId, $before, $now) {
                    self::saveSub($s->id, [
                        'planId' => $plan->id, 'cycle' => $cycle, 'status' => 'ACTIVE', 'isComplimentary' => false, 'customPrice' => $customPrice, 'contractedPrice' => '0.00',
                        'planVersion' => self::planVersionUp(), 'billingType' => null, 'currentPeriodStart' => $now, 'currentPeriodEnd' => B::addCycle($now, $cycle),
                        'cancelAt' => null, 'canceledAt' => null, 'cancelReason' => null, 'pastDueSince' => null, 'dunningStage' => 0,
                        'asaasSubscriptionId' => null, 'asaasStatus' => null, 'billingCustomer' => $customer,
                    ] + self::PENDING_CLEAR);
                    if ($s->tenant->status !== 'ACTIVE') {
                        $this->lifecycle->transition($tenantId, 'ACTIVE', 'CHECKOUT_FREE', ['strict' => false]);
                    }
                    $this->audit->log(['action' => 'subscription.checkout', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => $before, 'after' => ['planCode' => $plan->code, 'cycle' => $cycle, 'value' => 0]]);
                });

                return ['subscription' => $this->subscriptionView($this->load($tenantId)), 'invoice' => null, 'simulated' => $this->asaas()->platformConfig()['mode'] === 'SIMULATED'];
            }

            $gw = $this->asaas()->platform();
            $customerId = $this->ensureCustomer($gw, $s, $customer);
            if (Js::truthy($s->asaasSubscriptionId)) {
                $gw->deleteSubscription($s->asaasSubscriptionId);
            }
            // Grava o cliente antes de criar a assinatura (reaproveitado em nova tentativa).
            // Preferência local (PIX/BOLETO/CREDIT_CARD); createRemoteSubscription normaliza o envio ao Asaas.
            $billingType = Schemas::planBillingType($input['billingType'] ?? null);
            Db::adminTx(function () use ($s, $plan, $cycle, $price, $customPrice, $billingType, $customerId, $customer, $applied, $tenantId) {
                self::saveSub($s->id, [
                    'status' => 'PENDING_PAYMENT', 'planId' => $plan->id, 'cycle' => $cycle, 'contractedPrice' => B::fixed2($price), 'planVersion' => self::planVersionUp(),
                    'customPrice' => $customPrice, 'billingType' => $billingType, 'asaasSubscriptionId' => null, 'asaasCustomerId' => $customerId, 'billingCustomer' => $customer,
                    'currentPeriodStart' => null, 'currentPeriodEnd' => null, 'cancelAt' => null, 'canceledAt' => null, 'cancelReason' => null, 'isComplimentary' => false,
                ] + self::PENDING_CLEAR);
                if ($applied) {
                    $this->coupons->reserve($applied);
                }
                // Estado anterior ao checkout: permite desistir da contratação sem cancelar o escritório.
                if ($s->status !== 'PENDING_PAYMENT') {
                    $this->audit->log([
                        'action' => 'subscription.checkout.start', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId,
                        'before' => [
                            'status' => $s->status, 'planId' => $s->planId, 'cycle' => $s->cycle, 'isComplimentary' => $s->isComplimentary, 'customPrice' => B::money2($s->customPrice),
                            'contractedPrice' => B::money2($s->contractedPrice), 'currentPeriodStart' => $s->currentPeriodStart, 'currentPeriodEnd' => $s->currentPeriodEnd,
                        ],
                        'after' => ['planCode' => $plan->code, 'cycle' => $cycle, 'value' => $price],
                    ]);
                }
                if ($s->tenant->status === 'ACTIVE') {
                    $this->lifecycle->transition($tenantId, 'SUSPENDED', 'CHECKOUT_PENDING', ['suspendedReason' => 'PAYMENT_REQUIRED']);
                }
            });
            ['remote' => $remote, 'first' => $first] = $this->createRemoteSubscription($gw, $this->load($tenantId), $plan, $cycle, $billingType, $customerId, $price);
            Db::adminTx(function () use ($s, $plan, $cycle, $billingType, $remote, $customPrice, $price, $tenantId, $before, $input, $applied) {
                self::saveSub($s->id, [
                    'planId' => $plan->id, 'cycle' => $cycle, 'billingType' => $billingType, 'asaasSubscriptionId' => $remote['id'], 'asaasStatus' => $remote['status'] ?? 'ACTIVE',
                    'isComplimentary' => false, 'customPrice' => $customPrice, 'contractedPrice' => B::fixed2($price), 'cancelAt' => null, 'canceledAt' => null,
                    'pendingPlanId' => null, 'pendingCycle' => null, 'pendingChangeAt' => null, 'lastAsaasOpAt' => Carbon::now(),
                ]);
                $this->audit->log([
                    'action' => 'subscription.checkout', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => $before,
                    'after' => ['planCode' => $plan->code, 'cycle' => $cycle, 'billingType' => $input['billingType'] ?? null, 'asaasSubscriptionId' => $remote['id'], 'value' => $price, 'coupon' => $applied['code'] ?? null],
                ]);
            });
            // Origem que chegou ao checkout (link de e-mail ou WhatsApp com UTM): atribui a compra à campanha que a provocou.
            $origin = Origin::sanitize(is_array($input['origin'] ?? null) ? $input['origin'] : null);
            if ($origin !== [] && $first instanceof PlatformInvoice) {
                PlatformInvoice::admin()->where('id', $first->id)->where('tenantId', $tenantId)->update(['origin' => json_encode($origin, JSON_UNESCAPED_SLASHES)]);
            }

            return ['subscription' => $this->subscriptionView($this->load($tenantId)), 'invoice' => self::invoiceSummary($first), 'simulated' => $gw->mode === 'SIMULATED'];
        });
    }

    private function recoverIssuingSubscription(Subscription $s, mixed $gw): Subscription
    {
        if (Js::truthy($s->asaasSubscriptionId) || ! in_array($s->asaasStatus ?? '', ['ISSUING', 'VERIFYING'], true)) {
            return $s;
        }
        $remote = B::arr($gw->findSubscriptionByExternalReference("sub:{$s->id}"));
        if (! $remote) {
            throw Errors::conflict('ISSUANCE_VERIFYING', 'A emissão ainda está em verificação. Aguarde a confirmação antes de cancelar ou iniciar outra contratação.');
        }
        if (Js::truthy($remote['customer'] ?? null) && Js::truthy($s->asaasCustomerId) && $remote['customer'] !== $s->asaasCustomerId) {
            throw Errors::conflict('SUBSCRIPTION_OWNER_MISMATCH', 'A assinatura encontrada pertence a outra conta de cobrança.');
        }
        self::saveSub($s->id, ['asaasSubscriptionId' => $remote['id'], 'asaasStatus' => $remote['status'] ?? null]);

        return $this->load($s->tenantId);
    }

    /**
     * Desiste da contratação aguardando pagamento: remove a recorrência e as cobranças abertas no provedor e devolve a
     * assinatura (e o escritório suspenso por PAYMENT_REQUIRED) ao estado anterior ao checkout.
     */
    public function abandonCheckout(string $tenantId, string $actor): array
    {
        return $this->withLock($tenantId, function () use ($tenantId, $actor) {
            $s = $this->load($tenantId);
            if ($s->status !== 'PENDING_PAYMENT') {
                throw Errors::conflict('NO_PENDING_CHECKOUT', 'Não há contratação aguardando pagamento.');
            }
            $local = PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereIn('status', B::OPEN_STATUSES)->get();
            $needsRemote = Js::truthy($s->asaasSubscriptionId) || in_array($s->asaasStatus ?? '', ['ISSUING', 'VERIFYING'], true)
                || $local->contains(static fn ($i) => Js::truthy($i->asaasPaymentId) || Js::truthy($i->externalReference));
            $gw = $needsRemote ? $this->asaas()->platform() : null;
            if ($gw) {
                $s = $this->recoverIssuingSubscription($s, $gw);
            }
            // Registros de outro ambiente (`sim_…` × real) não existem nesta conta: nada a consultar ou remover no provedor.
            $here = static fn (?string $id) => self::inEnvironment($gw, $id);
            $remote = $here($s->asaasSubscriptionId) ? B::arrList($gw->subscriptionPayments($s->asaasSubscriptionId)) : [];
            foreach ($remote as $p) {
                if (B::isPaid($p['status'] ?? null)) {
                    $this->applyRemotePayment($p);
                    throw Errors::conflict('CHECKOUT_PAID', 'O pagamento desta contratação já foi confirmado. Atualize a página para ver o plano ativo.');
                }
            }
            $analysis = static fn ($status) => $status === 'AWAITING_RISK_ANALYSIS';
            if ($local->contains(static fn ($i) => $analysis($i->status)) || array_filter($remote, static fn ($p) => $analysis($p['status'] ?? null))) {
                throw Errors::conflict('PAYMENT_IN_ANALYSIS', 'Há um pagamento em análise. Aguarde a confirmação antes de desistir da contratação.');
            }
            foreach ($remote as $p) {
                if (empty($p['deleted']) && in_array($p['status'] ?? null, ['PENDING', 'OVERDUE'], true)) {
                    $gw->deletePayment($p['id']);
                }
            }
            $remoteIds = array_column($remote, 'id');
            foreach ($local as $inv) {
                if ($here($inv->asaasPaymentId) && ! in_array($inv->asaasPaymentId, $remoteIds, true)) {
                    $gw->deletePayment($inv->asaasPaymentId);
                }
            }
            if ($here($s->asaasSubscriptionId)) {
                $gw->deleteSubscription($s->asaasSubscriptionId);
            }

            $start = AuditLog::admin()->where('action', 'subscription.checkout.start')->where('entityId', $s->id)->orderBy('createdAt', 'desc')->first();
            $before = is_array($start?->before) ? $start->before : [];
            $beforeStatus = $before['status'] ?? null;
            $status = Js::truthy($beforeStatus) && $beforeStatus !== 'PENDING_PAYMENT' ? $beforeStatus : ($s->tenant->status === 'TRIAL' ? 'TRIAL' : 'CANCELED');
            $plan = (Js::truthy($before['planId'] ?? null) ? Plan::admin()->with('prices')->find($before['planId']) : null) ?: $s->plan;
            $cycle = $before['cycle'] ?? $s->cycle;
            $tablePrice = B::planPrice($plan, $cycle);
            $contracted = $before['contractedPrice'] ?? ($tablePrice !== null ? B::fixed2($tablePrice) : null);
            $now = Carbon::now();
            Db::adminTx(function () use ($s, $before, $status, $plan, $cycle, $contracted, $now, $tenantId, $actor, $local) {
                PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereIn('status', ['PENDING', 'OVERDUE'])->update(['status' => 'CANCELED', 'canceledAt' => $now, 'updatedAt' => $now]);
                // Desistir devolve o uso do cupom; um preço negociado anterior volta intacto logo abaixo.
                if (B::money2($s->customPrice) !== ($before['customPrice'] ?? null)) {
                    $this->coupons->release($tenantId, $s->customPrice);
                }
                $periodStart = $before['currentPeriodStart'] ?? null;
                $periodEnd = $before['currentPeriodEnd'] ?? null;
                self::saveSub($s->id, [
                    'status' => $status, 'planId' => $plan->id, 'cycle' => $cycle, 'planVersion' => self::planVersionUp(), 'contractedPrice' => $contracted,
                    'customPrice' => $before['customPrice'] ?? null, 'isComplimentary' => $before['isComplimentary'] ?? false,
                    'asaasSubscriptionId' => null, 'asaasStatus' => null, 'lastAsaasOpAt' => $now,
                    'currentPeriodStart' => Js::truthy($periodStart) ? Carbon::parse($periodStart)->utc() : ($status === 'ACTIVE' ? $now : null),
                    'currentPeriodEnd' => Js::truthy($periodEnd) ? Carbon::parse($periodEnd)->utc() : ($status === 'ACTIVE' ? B::addCycle($now, $cycle) : null),
                ] + ($status === 'CANCELED' ? ['canceledAt' => $s->canceledAt ?? $now] : []));
                if ($s->tenant->status === 'SUSPENDED' && $s->tenant->suspendedReason === 'PAYMENT_REQUIRED' && in_array($status, ['ACTIVE', 'TRIAL'], true)) {
                    $this->lifecycle->transition($tenantId, $status === 'TRIAL' ? 'TRIAL' : 'ACTIVE', 'CHECKOUT_ABANDONED');
                }
                $this->audit->log([
                    'action' => 'subscription.checkout.abandon', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId,
                    'before' => ['status' => $s->status, 'planCode' => $s->plan->code, 'cycle' => $s->cycle],
                    'after' => ['status' => $status, 'planCode' => $plan->code, 'cycle' => $cycle, 'actor' => $actor, 'invoicesCanceled' => $local->count()],
                ]);
            });

            return $this->subscriptionView($this->load($tenantId));
        });
    }

    /** Linha digitável do boleto, consultada uma vez e guardada na fatura (o vencimento ou valor novo a descarta). */
    public function invoiceBoleto(string $invoiceId, ?string $tenantId = null): array
    {
        $inv = PlatformInvoice::admin()->find($invoiceId);
        if (! $inv || ($tenantId && $inv->tenantId !== $tenantId)) {
            throw Errors::notFound('Fatura não encontrada.');
        }
        if (! in_array($inv->status, ['PENDING', 'OVERDUE'], true)) {
            throw Errors::conflict('INVOICE_NOT_PAYABLE', 'Esta fatura não está disponível para um novo pagamento.');
        }
        if (! Js::truthy($inv->asaasPaymentId) || ! in_array($inv->billingType, ['BOLETO', 'UNDEFINED', null], true)) {
            throw Errors::conflict('NOT_BOLETO', 'Esta fatura não aceita boleto.');
        }
        $identificationField = $inv->identificationField;
        if (! Js::truthy($identificationField)) {
            // Só no ambiente da cobrança: o simulado inventaria uma linha para a cobrança real, e ela ficaria gravada.
            $identificationField = B::arr($this->asaas()->platform($inv->asaasPaymentId)->identificationField($inv->asaasPaymentId))['identificationField'] ?? null;
            if (! Js::truthy($identificationField)) {
                throw Errors::upstream('A linha digitável ainda não está disponível. Use o boleto em PDF ou tente novamente em instantes.');
            }
            $inv->update(['identificationField' => $identificationField]);
        }

        return ['identificationField' => $identificationField, 'bankSlipUrl' => $inv->bankSlipUrl, 'dueDate' => $inv->dueDate, 'value' => B::money2($inv->value)];
    }

    /**
     * POST /subscription/invoices/:id/card — paga a fatura em aberto com o cartão digitado no Orvya.
     *
     * Usa `payWithCreditCard` do Asaas sem tokenização: número, validade, código de segurança e dados do titular seguem
     * direto para o Asaas nesta requisição e não são gravados, registrados em log nem devolvidos. A assinatura não muda
     * (no Asaas, quem paga com cartão segue com a recorrência em `UNDEFINED`); só a cobrança desta fatura é paga, e o
     * pagamento aprovado entra no mesmo pipeline dos webhooks, ativando o plano na hora.
     *
     * @param  array{card: array<string, string>, holder: array<string, ?string>}  $input
     * @return array{outcome: string, invoice: array<string, mixed>, subscription: array<string, mixed>}
     */
    public function payInvoiceWithCard(string $invoiceId, #[\SensitiveParameter] array $input, ?string $tenantId = null): array
    {
        $tenantId ??= Ctx::tenantId();

        return $this->withLock($tenantId, function () use ($invoiceId, $input, $tenantId) {
            $inv = PlatformInvoice::admin()->find($invoiceId);
            if (! $inv || $inv->tenantId !== $tenantId) {
                throw Errors::notFound('Fatura não encontrada.');
            }
            if ($inv->status === 'AWAITING_RISK_ANALYSIS') {
                throw Errors::conflict('PAYMENT_IN_ANALYSIS', 'O pagamento desta fatura está em análise. Aguarde a confirmação antes de tentar de novo.');
            }
            if (! in_array($inv->status, ['PENDING', 'OVERDUE'], true) || ! Js::truthy($inv->asaasPaymentId)) {
                throw Errors::conflict('INVOICE_NOT_PAYABLE', 'Esta fatura não está disponível para um novo pagamento.');
            }
            $s = $this->load($tenantId);
            $gw = $this->asaas()->platform($inv->asaasPaymentId);
            $verifyKey = "card:verify:{$inv->id}";
            if (Redis::connection()->get($verifyKey)) {
                // A tentativa anterior ficou sem resposta conclusiva: só o estado atual da cobrança diz se ela foi paga.
                $settled = $this->settleCardPayment($s, $inv, B::arr($gw->getPayment($inv->asaasPaymentId)));
                if ($settled && $settled['outcome'] !== 'PENDING') {
                    return $settled;
                }
                throw Errors::conflict('CARD_PAYMENT_VERIFYING', 'Ainda estamos confirmando a tentativa anterior com o Asaas. Aguarde um minuto antes de tentar de novo.');
            }
            try {
                foreach (self::CARD_ATTEMPTS as [$max, $window]) {
                    app(RateLimitService::class)->hit("plan-card:$tenantId:$window", $max, $window);
                }
            } catch (AppError $e) {
                throw $e->errorCode === 'RATE_LIMITED' ? Errors::rateLimited('Muitas tentativas de pagamento com cartão. Aguarde alguns minutos e tente novamente.') : $e;
            }
            if (! in_array($inv->billingType, ['UNDEFINED', 'CREDIT_CARD', null], true)) {
                // Fatura emitida para PIX ou boleto: passa a aceitar qualquer forma antes do cartão. A assinatura não muda.
                $inv = $this->upsertInvoiceFromPayment($s, B::arr($gw->updatePayment($inv->asaasPaymentId, ['billingType' => 'UNDEFINED'])) ?? []);
            }
            try {
                $p = B::arr($gw->payWithCreditCard($inv->asaasPaymentId, self::cardPayload($input, $s)));
            } catch (Throwable $e) {
                if (B::uncertain($e)) {
                    // O pagamento com cartão não é idempotente: nada de nova tentativa até a cobrança mostrar o resultado.
                    Redis::connection()->set($verifyKey, '1', 'EX', self::CARD_VERIFY_TTL);
                    try {
                        $settled = $this->settleCardPayment($s, $inv, B::arr($gw->getPayment($inv->asaasPaymentId)));
                    } catch (Throwable) {
                        $settled = null;
                    }
                    if ($settled && $settled['outcome'] !== 'PENDING') {
                        return $settled;
                    }
                    $this->auditCard($inv, 'UNCERTAIN');
                    throw new AppError(502, 'CARD_PAYMENT_UNCERTAIN', 'O Asaas não confirmou o pagamento a tempo. Aguarde um minuto: se ele for aprovado, o plano é ativado automaticamente. Só tente de novo se a fatura continuar em aberto.');
                }
                if ($e instanceof AppError && $e->status === 422 && str_starts_with($e->errorCode, 'ASAAS_')) {
                    $this->auditCard($inv, 'DECLINED');
                    // A mensagem do Asaas orienta o pagador; sequências longas de dígitos nunca voltam na resposta.
                    $reason = trim((string) preg_replace('/\d{6,}/', '•••', $e->getMessage()));
                    throw new AppError(422, 'CARD_DECLINED', $reason !== '' ? $reason : 'O pagamento não foi aprovado. Confira os dados do cartão ou use outro cartão.');
                }
                throw $e;
            }
            $settled = $this->settleCardPayment($s, $inv, $p);
            if (! $settled || $settled['outcome'] === 'PENDING') {
                // Aceito sem confirmação imediata: o resultado chega pelo webhook; uma nova tentativa espera por ele.
                Redis::connection()->set($verifyKey, '1', 'EX', self::CARD_VERIFY_TTL);
            }

            return $settled ?? ['outcome' => 'PENDING', 'invoice' => self::invoiceView(PlatformInvoice::admin()->findOrFail($inv->id)), 'subscription' => $this->subscriptionView($this->load($tenantId))];
        });
    }

    /**
     * Corpo de `payWithCreditCard`: o titular informa CPF/CNPJ, celular, CEP e número; sem e-mail próprio, vale o de cobrança.
     *
     * @param  array{card: array<string, string>, holder: array<string, ?string>}  $input
     * @return array{creditCard: array<string, string>, creditCardHolderInfo: array<string, ?string>}
     */
    private static function cardPayload(#[\SensitiveParameter] array $input, Subscription $s): array
    {
        $card = $input['card'];
        $holder = $input['holder'];
        $billing = is_array($s->billingCustomer) ? $s->billingCustomer : [];
        $email = Js::truthy($holder['email'] ?? null) ? $holder['email'] : ($billing['email'] ?? $s->tenant->email);
        if (! Js::truthy($email)) {
            throw Errors::field('holder.email', 'Informe o e-mail do titular do cartão.');
        }

        return [
            'creditCard' => [
                'holderName' => $card['holderName'], 'number' => $card['number'], 'expiryMonth' => $card['expiryMonth'],
                'expiryYear' => $card['expiryYear'], 'ccv' => $card['ccv'],
            ],
            'creditCardHolderInfo' => [
                'name' => $card['holderName'], 'email' => $email, 'cpfCnpj' => $holder['cpfCnpj'], 'postalCode' => $holder['postalCode'],
                'addressNumber' => $holder['addressNumber'], 'addressComplement' => $holder['addressComplement'] ?? null,
                'phone' => $holder['phone'], 'mobilePhone' => $holder['phone'],
            ],
        ];
    }

    /**
     * Aplica a cobrança devolvida pelo Asaas depois do cartão: paga ou em análise, segue pelo pipeline dos webhooks
     * (ativa o plano, envia o recibo). `null` quando ela não é desta fatura.
     *
     * @param  array<string, mixed>|null  $p
     * @return array{outcome: string, invoice: array<string, mixed>, subscription: array<string, mixed>}|null
     */
    private function settleCardPayment(Subscription $s, PlatformInvoice $inv, ?array $p): ?array
    {
        if (! $p || ($p['id'] ?? null) !== $inv->asaasPaymentId) {
            return null;
        }
        $status = ! empty($p['deleted']) ? 'CANCELED' : B::mapRemoteStatus($p['status'] ?? null);
        $outcome = B::isPaid($status) ? 'PAID' : ($status === 'AWAITING_RISK_ANALYSIS' ? 'ANALYSIS' : 'PENDING');
        if ($outcome !== 'PENDING') {
            // Final, bandeira e eventual token do cartão ficam no Asaas: o evento interno leva só a cobrança.
            unset($p['creditCard'], $p['creditCardToken']);
            $this->applyRemotePayment($p);
            $this->auditCard($inv, $outcome === 'PAID' ? 'APPROVED' : 'ANALYSIS');
        }

        return [
            'outcome' => $outcome,
            'invoice' => self::invoiceView(PlatformInvoice::admin()->findOrFail($inv->id)),
            'subscription' => $this->subscriptionView($this->load($s->tenantId)),
        ];
    }

    /** Registro da tentativa com cartão na auditoria: só o resultado, nunca dados do cartão ou do titular. */
    private function auditCard(PlatformInvoice $inv, string $result): void
    {
        $this->audit->log(['action' => 'subscription.invoice.card', 'entity' => 'PlatformInvoice', 'entityId' => $inv->id, 'tenantId' => $inv->tenantId, 'after' => ['result' => $result]]);
    }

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
        $s = $this->load($tenantId);
        if ($s->tenant->deletedAt) {
            throw Errors::notFound('Escritório não encontrado.');
        }
        $cycle = $input['cycle'];
        $plan = $this->plan($input['planCode'], ['requirePublic' => $actor === 'TENANT']);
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
            if ($charge < $this->billingGeneral()['minProrationValue']) {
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
        $quoteToken = self::token($quote + ['tenantId' => $tenantId, 'actor' => $actor, 'version' => self::iso($s->updatedAt)]);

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
        return $this->withLock($tenantId, function () use ($tenantId, $input, $actor) {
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
                    $this->updateRemoteValue($this->asaas()->platform(), $s, $newPrice, $cycle, $plan, B::isoOf($at));
                }
                Db::adminTx(function () use ($s, $plan, $cycle, $at, $newPrice, $customPrice, $auditAction, $tenantId, $before, $when) {
                    self::saveSub($s->id, ['pendingPlanId' => $plan->id, 'pendingCycle' => $cycle, 'pendingChangeAt' => $at, 'pendingPrice' => B::fixed2($newPrice), 'pendingCustomPrice' => $customPrice]);
                    $this->audit->log(['action' => $auditAction, 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => $before, 'after' => ['pendingPlan' => $plan->code, 'pendingCycle' => $cycle, 'at' => $at, 'when' => $when]]);
                });

                return ['subscription' => $this->subscriptionView($this->load($tenantId)), 'prorationInvoice' => null, 'scheduled' => true, 'effectiveAt' => $at];
            }

            $prorationInvoice = null;
            $periodData = [];
            if ($paid && $when === 'NOW_PRORATA') {
                $gw = $this->asaas()->platform();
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
                    $prorationInvoice = $this->upsertInvoiceFromPayment($s, $p, 'PRORATION', $inv->description);
                }
                if ($s->cycle === 'MONTHLY' && $cycle === 'YEARLY') {
                    $end = B::addCycle(B::dateOf(B::todaySP()), 'YEARLY');
                    $this->updateRemoteValue($gw, $s, $newPrice, $cycle, $plan, B::isoOf($end), true);
                    $periodData = ['currentPeriodStart' => B::dateOf(B::todaySP()), 'currentPeriodEnd' => $end];
                } else {
                    $this->updateRemoteValue($gw, $s, $newPrice, $cycle, $plan);
                }
            } elseif (Js::truthy($s->asaasSubscriptionId) && ! $s->isComplimentary) {
                $this->updateRemoteValue($this->asaas()->platform(), $s, $newPrice, $cycle, $plan);
            }

            Db::adminTx(function () use ($s, $plan, $cycle, $newPrice, $customPrice, $periodData, $auditAction, $tenantId, $before, $when, $prorationInvoice, $newMonthly, $curMonthly) {
                self::saveSub($s->id, [
                    'planId' => $plan->id, 'cycle' => $cycle, 'contractedPrice' => B::fixed2($newPrice), 'planVersion' => self::planVersionUp(),
                    'billingType' => Js::truthy($s->billingType) ? Schemas::planBillingType($s->billingType) : null, 'lastAsaasOpAt' => Carbon::now(), 'customPrice' => $customPrice,
                ] + self::PENDING_CLEAR + $periodData);
                $this->audit->log([
                    'action' => $auditAction, 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => $before,
                    'after' => ['planCode' => $plan->code, 'cycle' => $cycle, 'when' => $when, 'proration' => $prorationInvoice ? B::money2($prorationInvoice->value) : null, 'deltaMrr' => B::round2($newMonthly - $curMonthly)],
                ]);
            });
            $this->syncMonitoringQuota($tenantId);

            return [
                'subscription' => $this->subscriptionView($this->load($tenantId)),
                'prorationInvoice' => $prorationInvoice ? self::invoiceView($prorationInvoice) : null, 'scheduled' => false, 'effectiveAt' => $now,
            ];
        });
    }

    /** Aplica o limite de monitoramentos do plano vigente (suspende excedentes ou retoma vagas). Falha não desfaz a troca: a cota é reconciliada de novo nos ciclos de monitoramento. */
    private function syncMonitoringQuota(string $tenantId): void
    {
        try {
            $this->limits->monitoringQuota($tenantId);
        } catch (Throwable $e) {
            Log::warning("Cota de monitoramento de $tenantId será reconciliada depois: ".$e->getMessage());
        }
    }

    /** Altera a recorrência aberta e somente as cobranças da próxima renovação. */
    private function updateRemoteValue(mixed $gw, Subscription $s, float $value, string $cycle, Plan $plan, ?string $boundary = null, bool $resetPeriod = false): void
    {
        $boundary ??= B::isoOf($s->currentPeriodEnd) ?? B::todaySP();
        if (! Js::truthy($s->asaasSubscriptionId)) {
            return;
        }
        $remote = B::arr($gw->getSubscription($s->asaasSubscriptionId));
        if (! $remote || ! empty($remote['deleted'])) {
            throw Errors::conflict('REMOTE_SUBSCRIPTION_MISSING', 'A assinatura não foi encontrada no Asaas. Sincronize a cobrança antes de alterar o plano.');
        }
        $payments = B::arrList($gw->subscriptionPayments($s->asaasSubscriptionId));
        $from = $resetPeriod ? (B::isoOf($s->currentPeriodEnd) ?? B::todaySP()) : $boundary;
        $future = array_values(array_filter($payments, static fn ($p) => empty($p['deleted']) && strcmp((string) $p['dueDate'], $from) >= 0 && in_array($p['status'] ?? null, ['PENDING', 'OVERDUE'], true)));
        foreach ($payments as $p) {
            if (strcmp((string) $p['dueDate'], $from) >= 0 && ($p['status'] ?? null) === 'AWAITING_RISK_ANALYSIS') {
                throw Errors::conflict('PAYMENT_IN_ANALYSIS', 'Há um pagamento de renovação em análise. Aguarde a confirmação antes de alterar o plano.');
            }
        }
        $keep = array_values(array_filter($future, static fn ($p) => $value > 0 && (! $resetPeriod || strcmp((string) $p['dueDate'], $boundary) >= 0)));
        $keepIds = array_column($keep, 'id');
        $billingType = B::hostedBillingType($s->billingType);
        // Legado CREDIT_CARD: mude a forma separadamente antes de enviar valor/vencimento.
        if (($remote['billingType'] ?? null) === 'CREDIT_CARD') {
            $gw->updateSubscription($remote['id'], ['billingType' => 'UNDEFINED', 'updatePendingPayments' => false]);
        }
        $next = $keep !== [] ? B::isoOf(B::addCycle(B::dateOf(max(array_column($keep, 'dueDate'))), $cycle)) : $boundary;
        $payload = ['billingType' => $billingType];
        if ($value > 0) {
            $payload += ['value' => $value, 'cycle' => $cycle, 'description' => $this->description($plan, $cycle), 'status' => 'ACTIVE'];
            if ($cycle !== ($remote['cycle'] ?? null) || $resetPeriod || ($remote['status'] ?? null) !== 'ACTIVE') {
                $payload['nextDueDate'] = $next;
            }
        } else {
            $payload['status'] = 'INACTIVE';
        }
        $changed = B::arr($gw->updateSubscription($remote['id'], $payload + ['updatePendingPayments' => false])) ?? [];
        $changedValue = (float) Js::number($changed['value'] ?? null);
        if ($value > 0 && (! is_finite($changedValue) || abs($changedValue - $value) > 0.004 || ($changed['cycle'] ?? null) !== $cycle || ($changed['billingType'] ?? null) === 'CREDIT_CARD')) {
            throw Errors::upstream('O Asaas não confirmou as novas condições da assinatura. Sincronize a cobrança antes de tentar novamente.');
        }
        foreach ($future as $p) {
            $open = PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->whereIn('status', ['PENDING', 'OVERDUE']);
            if (! in_array($p['id'], $keepIds, true)) {
                $gw->deletePayment($p['id']);
                $open->update(['status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'updatedAt' => Carbon::now()]);
            } else {
                $updated = B::arr($gw->updatePayment($p['id'], ['value' => $value, 'billingType' => $billingType, 'description' => $this->description($plan, $cycle)]));
                $this->upsertInvoiceFromPayment(['id' => $s->id, 'tenantId' => $s->tenantId, 'cycle' => $cycle], $updated);
                $open->update(['cycle' => $cycle, 'updatedAt' => Carbon::now()]);
            }
        }
    }

    public function cancelScheduledChange(string $tenantId): array
    {
        return $this->withLock($tenantId, function () use ($tenantId) {
            $s = $this->load($tenantId);
            if (! Js::truthy($s->pendingPlanId) && ! Js::truthy($s->pendingCycle)) {
                throw Errors::notFound('Não há mudança agendada.');
            }
            if (PlatformInvoice::admin()->where('subscriptionId', $s->id)->where('kind', 'SUBSCRIPTION')->whereIn('status', B::PAID_STATUSES)
                ->where('dueDate', '>=', $s->pendingChangeAt ?? $s->currentPeriodEnd ?? Carbon::now())->count()) {
                throw Errors::conflict('RENEWAL_PAID', 'A renovação desta mudança já foi paga. A mudança será aplicada na data informada.');
            }
            if (Js::truthy($s->asaasSubscriptionId) && ! $s->isComplimentary) {
                $this->updateRemoteValue($this->asaas()->platform(), $s, B::subscriptionValue($s, $s->plan), $s->cycle, $s->plan, B::isoOf($s->pendingChangeAt ?? $s->currentPeriodEnd) ?? B::todaySP());
            }
            Db::adminTx(function () use ($s, $tenantId) {
                self::saveSub($s->id, self::PENDING_CLEAR);
                $this->audit->log(['action' => 'subscription.scheduled.cancel', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => ['pendingPlanId' => $s->pendingPlanId, 'pendingCycle' => $s->pendingCycle]]);
            });

            return $this->subscriptionView($this->load($tenantId));
        });
    }

    /**
     * Cancelamento (doc 06 §A.5.3): ao fim do período (INACTIVE no Asaas) ou imediato (DELETE + cobranças em aberto).
     *
     * @param  array{when: string, reason: string, detail?: ?string}  $input
     */
    public function cancel(string $tenantId, array $input, ?string $expectedVersion = null): array
    {
        return $this->withLock($tenantId, function () use ($tenantId, $input, $expectedVersion) {
            $s = $this->load($tenantId);
            if (Js::truthy($expectedVersion) && self::iso($s->updatedAt) !== $expectedVersion) {
                throw Errors::conflict('PREVIEW_CHANGED', 'A assinatura mudou. Confira uma nova prévia antes de confirmar.');
            }
            if ($s->status === 'CANCELED') {
                throw Errors::conflict('ALREADY_CANCELED', 'A assinatura já está cancelada.');
            }
            $gw = Js::truthy($s->asaasSubscriptionId) || in_array($s->asaasStatus ?? '', ['ISSUING', 'VERIFYING'], true) ? $this->asaas()->platform() : null;
            if ($gw) {
                $s = $this->recoverIssuingSubscription($s, $gw);
            }
            $reason = mb_substr(implode(' — ', array_filter([$input['reason'] ?? null, $input['detail'] ?? null], [Js::class, 'truthy'])), 0, 1000);
            if (($input['when'] ?? null) === 'PERIOD_END') {
                $now = Carbon::now();
                $cancelAt = $s->status === 'PENDING_PAYMENT' ? $now
                    : ($s->currentPeriodEnd && $s->currentPeriodEnd->gt($now) ? $s->currentPeriodEnd
                        : ($s->status === 'TRIAL' && $s->tenant->trialEndsAt && $s->tenant->trialEndsAt->gt($now) ? $s->tenant->trialEndsAt : $now));
                // Assinatura de outro ambiente não existe nesta conta: o cancelamento segue só no Orvya.
                if (self::inEnvironment($gw, $s->asaasSubscriptionId)) {
                    $gw->updateSubscription($s->asaasSubscriptionId, ['status' => 'INACTIVE']);
                    foreach (B::arrList($gw->subscriptionPayments($s->asaasSubscriptionId)) as $p) {
                        if (empty($p['deleted']) && strcmp((string) $p['dueDate'], B::isoOf($cancelAt)) >= 0 && in_array($p['status'] ?? null, ['PENDING', 'OVERDUE'], true)) {
                            $gw->deletePayment($p['id']);
                            PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->whereIn('status', ['PENDING', 'OVERDUE'])->update(['status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'updatedAt' => Carbon::now()]);
                        }
                    }
                }
                Db::adminTx(function () use ($s, $cancelAt, $reason, $tenantId) {
                    self::saveSub($s->id, ['cancelAt' => $cancelAt, 'cancelReason' => $reason, 'asaasStatus' => Js::truthy($s->asaasSubscriptionId) ? 'INACTIVE' : $s->asaasStatus, 'lastAsaasOpAt' => Carbon::now()] + self::PENDING_CLEAR);
                    $this->audit->log(['action' => 'subscription.cancel', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => ['status' => $s->status], 'after' => ['when' => 'PERIOD_END', 'cancelAt' => $cancelAt], 'reason' => $reason]);
                });
                if ($cancelAt->lte(Carbon::now())) {
                    $this->cancelNow($this->load($tenantId), $reason, $gw, false);
                }

                return $this->subscriptionView($this->load($tenantId));
            }
            $this->cancelNow($s, $reason, $gw);

            return $this->subscriptionView($this->load($tenantId));
        });
    }

    private function cancelNow(Subscription $s, string $reason, mixed $gw, bool $cancelDebts = true): void
    {
        $platform = fn () => $gw ?? $this->asaas()->platform();
        $uncertain = PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereIn('status', B::OPEN_STATUSES)->whereNull('asaasPaymentId')->whereNotNull('externalReference')->get();
        foreach ($uncertain as $inv) {
            $remote = B::arr($platform()->findPaymentByExternalReference($inv->externalReference));
            if (! $remote) {
                throw Errors::conflict('ISSUANCE_VERIFYING', 'Há cobrança em verificação. Confira a emissão antes de cancelar a assinatura.');
            }
            $this->upsertInvoiceFromPayment($s, $remote, $inv->kind, $inv->description);
            if (B::isPaid($remote['status'] ?? null)) {
                $this->applyRemotePayment($remote);
            }
        }
        $limit = B::isoOf($s->cancelAt) ?? B::todaySP();
        // Assinatura e cobranças de outro ambiente (`sim_…` × real) não existem nesta conta: só o registro local é cancelado.
        if (self::inEnvironment($gw, $s->asaasSubscriptionId)) {
            foreach (B::arrList($gw->subscriptionPayments($s->asaasSubscriptionId)) as $p) {
                if (empty($p['deleted']) && in_array($p['status'] ?? null, ['PENDING', 'OVERDUE'], true) && ($cancelDebts || strcmp((string) $p['dueDate'], $limit) >= 0)) {
                    $gw->deletePayment($p['id']);
                    PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->update(['status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'updatedAt' => Carbon::now()]);
                }
            }
            $gw->deleteSubscription($s->asaasSubscriptionId);
        }
        $openQuery = PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereIn('status', ['PENDING', 'OVERDUE', 'AWAITING_RISK_ANALYSIS']);
        if (! $cancelDebts) {
            $openQuery->where('dueDate', '>=', B::dateOf($limit));
        }
        $open = $openQuery->get();
        foreach ($open as $inv) {
            if (Js::truthy($inv->asaasPaymentId) && self::inEnvironment($platform(), $inv->asaasPaymentId)) {
                $remote = B::arr($platform()->getPayment($inv->asaasPaymentId));
                if ($remote && B::isPaid($remote['status'] ?? null)) {
                    $this->applyRemotePayment($remote);

                    continue;
                }
                if (! $cancelDebts && $remote && empty($remote['deleted']) && strcmp((string) $remote['dueDate'], $limit) < 0) {
                    $this->upsertInvoiceFromPayment($s, $remote);

                    continue;
                }
                $platform()->deletePayment($inv->asaasPaymentId);
            }
            PlatformInvoice::admin()->findOrFail($inv->id)->update(['status' => 'CANCELED', 'canceledAt' => Carbon::now()]);
        }
        Db::adminTx(function () use ($s, $reason, $open) {
            self::saveSub($s->id, [
                'status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'cancelAt' => null, 'cancelReason' => $reason,
                'asaasStatus' => Js::truthy($s->asaasSubscriptionId) ? 'INACTIVE' : null, 'lastAsaasOpAt' => Carbon::now(),
            ] + self::PENDING_CLEAR);
            $this->lifecycle->transition($s->tenantId, 'CANCELED', 'SUBSCRIPTION_CANCELED', ['reason' => $reason, 'strict' => false]);
            $this->audit->log([
                'action' => 'subscription.cancel', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $s->tenantId, 'before' => ['status' => $s->status],
                'after' => ['when' => 'NOW', 'status' => 'CANCELED', 'invoicesCanceled' => $open->count()], 'reason' => $reason,
            ]);
        });
    }

    /** Efetiva um cancelamento agendado (cancelAt atingido) ou da régua. */
    public function applyCancellation(string $subscriptionId, string $reason): void
    {
        $s = $this->loadById($subscriptionId);
        $this->withLock($s->tenantId, function () use ($s, $reason) {
            $current = $this->load($s->tenantId);
            if ($current->status === 'CANCELED') {
                return;
            }
            $this->cancelNow($current, $reason, Js::truthy($current->asaasSubscriptionId) ? $this->asaas()->platform() : null, ! $current->cancelAt);
        });
    }

    /** Desfaz o cancelamento agendado (REATIVAR antes de cancelAt). */
    public function undoCancel(string $tenantId, ?string $expectedVersion = null): array
    {
        return $this->withLock($tenantId, function () use ($tenantId, $expectedVersion) {
            $s = $this->load($tenantId);
            if (Js::truthy($expectedVersion) && self::iso($s->updatedAt) !== $expectedVersion) {
                throw Errors::conflict('PREVIEW_CHANGED', 'A assinatura mudou. Confira uma nova prévia antes de confirmar.');
            }
            if ($s->status === 'CANCELED') {
                throw Errors::conflict('CANCEL_ALREADY_EFFECTIVE', 'O cancelamento já foi efetivado. Contrate novamente um plano.');
            }
            if (! $s->cancelAt) {
                throw Errors::conflict('NOT_SCHEDULED', 'Não há cancelamento agendado.');
            }
            if ($s->cancelAt->lte(Carbon::now())) {
                throw Errors::conflict('CANCEL_ALREADY_EFFECTIVE', 'A data do cancelamento já foi atingida. Aguarde a conclusão para solicitar uma nova contratação.');
            }
            if (Js::truthy($s->asaasSubscriptionId)) {
                $gw = $this->asaas()->platform();
                try {
                    $gw->updateSubscription($s->asaasSubscriptionId, ['status' => 'ACTIVE', 'billingType' => B::hostedBillingType($s->billingType), 'nextDueDate' => B::isoOf($s->currentPeriodEnd) ?? B::addDaysIso(B::todaySP(), 1)]);
                } catch (AppError $e) {
                    throw $e;
                } catch (Throwable $e) {
                    throw Errors::upstream($e->getMessage());
                }
            }
            Db::adminTx(function () use ($s, $tenantId) {
                self::saveSub($s->id, ['cancelAt' => null, 'cancelReason' => null, 'asaasStatus' => Js::truthy($s->asaasSubscriptionId) ? 'ACTIVE' : $s->asaasStatus, 'lastAsaasOpAt' => Carbon::now()]);
                $this->audit->log(['action' => 'subscription.cancel.undo', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => ['cancelAt' => $s->cancelAt]]);
            });

            return $this->subscriptionView($this->load($tenantId));
        });
    }

    /**
     * Reativação (Super Admin): CANCELED/SUSPENDED → ativo; nova assinatura no Asaas quando há dados de cobrança.
     *
     * @param  array{planCode?: ?string, cycle?: ?string, graceDays?: int|float|null}  $input
     */
    public function reactivate(string $tenantId, array $input): array
    {
        return $this->withLock($tenantId, function () use ($tenantId, $input) {
            $s = $this->load($tenantId);
            $plan = Js::truthy($input['planCode'] ?? null) ? $this->plan($input['planCode']) : $s->plan;
            $cycle = $input['cycle'] ?? $s->cycle;
            $samePlan = $s->planId === $plan->id && $cycle === $s->cycle;
            $price = $samePlan ? B::subscriptionValue($s, $s->plan) : B::planPrice($plan, $cycle);
            if ($price === null) {
                throw Errors::field('cycle', 'Este plano não está disponível neste ciclo.');
            }
            $now = Carbon::now();
            $asaasSubscriptionId = $s->asaasSubscriptionId;
            $status = $s->status;
            if ($s->status === 'CANCELED') {
                $status = 'ACTIVE';
                $customer = is_array($s->billingCustomer) ? $s->billingCustomer : null;
                if (! $s->isComplimentary && $price > 0 && Js::truthy($customer['cpfCnpj'] ?? null)) {
                    $gw = $this->asaas()->platform();
                    $customerId = $this->ensureCustomer($gw, $s, $customer);
                    self::saveSub($s->id, ['asaasCustomerId' => $customerId]);
                    $asaasSubscriptionId = $this->createRemoteSubscription($gw, $s, $plan, $cycle, Schemas::planBillingType($s->billingType), $customerId, $price)['remote']['id'];
                } else {
                    $asaasSubscriptionId = null;
                }
            } elseif (in_array($s->status, ['SUSPENDED', 'PAST_DUE'], true)) {
                if (! $samePlan && Js::truthy($s->asaasSubscriptionId) && ! $s->isComplimentary) {
                    $this->updateRemoteValue($this->asaas()->platform(), $s, $price, $cycle, $plan);
                }
                $status = 'ACTIVE';
            }
            $graceDays = $input['graceDays'] ?? null;
            $graceUntil = Js::truthy($graceDays) ? Carbon::createFromTimestampMs($now->getTimestampMs() + (int) ($graceDays * 86400000))->utc() : null;
            Db::adminTx(function () use ($s, $status, $plan, $cycle, $price, $samePlan, $asaasSubscriptionId, $now, $graceUntil, $tenantId) {
                self::saveSub($s->id, [
                    'status' => $status, 'planId' => $plan->id, 'cycle' => $cycle, 'contractedPrice' => B::fixed2($price), 'customPrice' => $samePlan ? $s->customPrice : null,
                    'planVersion' => self::planVersionUp(), 'canceledAt' => null, 'cancelAt' => null, 'asaasSubscriptionId' => $asaasSubscriptionId,
                    'asaasStatus' => Js::truthy($asaasSubscriptionId) ? 'ACTIVE' : null,
                ] + ($s->status === 'CANCELED' ? ['currentPeriodStart' => $now, 'currentPeriodEnd' => B::addCycle($now, $cycle), 'dunningStage' => 0, 'pastDueSince' => null] : []));
                if ($graceUntil) {
                    Tenant::admin()->findOrFail($tenantId)->update(['dunningPausedUntil' => $graceUntil]);
                }
                $this->lifecycle->transition($tenantId, 'ACTIVE', 'REACTIVATE');
                $this->audit->log([
                    'action' => 'tenant.reactivate', 'entity' => 'Tenant', 'entityId' => $tenantId, 'tenantId' => $tenantId,
                    'before' => ['status' => $s->tenant->status, 'subscription' => $s->status], 'after' => ['status' => 'ACTIVE', 'planCode' => $plan->code, 'cycle' => $cycle, 'graceUntil' => $graceUntil],
                ]);
            });

            return $this->subscriptionView($this->load($tenantId));
        });
    }

    public function setBillingType(string $tenantId, string $preferred, ?string $expectedVersion = null): array
    {
        return $this->withLock($tenantId, function () use ($tenantId, $preferred, $expectedVersion) {
            $billingType = Schemas::planBillingType($preferred);
            $remoteType = B::hostedBillingType($billingType);
            $s = $this->load($tenantId);
            if (Js::truthy($expectedVersion) && self::iso($s->updatedAt) !== $expectedVersion) {
                throw Errors::conflict('PREVIEW_CHANGED', 'A assinatura mudou. Confira uma nova prévia antes de confirmar.');
            }
            $gw = $this->asaas()->platform();
            if (Js::truthy($s->asaasSubscriptionId)) {
                $gw->updateSubscription($s->asaasSubscriptionId, ['billingType' => $remoteType, 'updatePendingPayments' => false]);
            }
            $open = PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereIn('status', ['PENDING', 'OVERDUE'])->get();
            foreach ($open as $inv) {
                if (Js::truthy($inv->asaasPaymentId)) {
                    $payment = B::arr($gw->updatePayment($inv->asaasPaymentId, ['billingType' => $remoteType]));
                    $this->upsertInvoiceFromPayment($s, $payment);
                    Redis::connection()->del("asaas:pix:{$inv->asaasPaymentId}");
                }
            }
            Db::adminTx(function () use ($s, $billingType, $remoteType, $tenantId) {
                self::saveSub($s->id, ['billingType' => $billingType, 'lastAsaasOpAt' => Carbon::now()]);
                PlatformInvoice::admin()->where('subscriptionId', $s->id)->whereNull('asaasPaymentId')->whereIn('status', ['PENDING', 'OVERDUE'])->update(['billingType' => $remoteType, 'updatedAt' => Carbon::now()]);
                $this->audit->log(['action' => 'subscription.billingType', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'before' => ['billingType' => $s->billingType], 'after' => ['billingType' => $billingType]]);
            });

            return $this->subscriptionView($this->load($tenantId));
        });
    }

    /** Sincroniza status remoto da assinatura (Super Admin). */
    public function sync(string $tenantId, bool $recoverCheckout = true): array
    {
        $s = $this->load($tenantId);
        if (! Js::truthy($s->asaasSubscriptionId) && $s->status === 'PENDING_PAYMENT') {
            if ($recoverCheckout) {
                return $this->retryCheckout($tenantId)['subscription'];
            }
            // Uma resposta perdida pode ter deixado a assinatura já criada no provedor.
            // A conciliação só procura a referência existente; nunca repete a emissão.
            $s = $this->withLock($tenantId, function () use ($tenantId) {
                $fresh = $this->load($tenantId);
                if (Js::truthy($fresh->asaasSubscriptionId) || $fresh->status !== 'PENDING_PAYMENT') {
                    return $fresh;
                }
                if (! in_array($fresh->asaasStatus ?? '', ['ISSUING', 'VERIFYING'], true)) {
                    throw Errors::conflict('CHECKOUT_RECOVERY_REQUIRED', 'A contratação pendente exige uma nova confirmação para retomada.');
                }

                return $this->recoverIssuingSubscription($fresh, $this->asaas()->platform());
            });
        }
        if (! Js::truthy($s->asaasSubscriptionId)) {
            return $this->subscriptionView($s);
        }
        // Assinatura de outro ambiente: 409 BILLING_ENVIRONMENT_MISMATCH em vez do 404 do Asaas.
        $gw = $this->asaas()->platform($s->asaasSubscriptionId);
        $remote = B::arr($gw->getSubscription($s->asaasSubscriptionId));
        if (Js::truthy($remote['customer'] ?? null) && Js::truthy($s->asaasCustomerId) && $remote['customer'] !== $s->asaasCustomerId) {
            throw Errors::conflict('SUBSCRIPTION_SCOPE_MISMATCH', 'O provedor devolveu uma assinatura de outra conta.');
        }
        $payments = B::arrList($gw->subscriptionPayments($s->asaasSubscriptionId));
        foreach ($payments as $p) {
            if (Js::truthy($p['customer'] ?? null) && Js::truthy($s->asaasCustomerId) && $p['customer'] !== $s->asaasCustomerId) {
                throw Errors::conflict('PAYMENT_SCOPE_MISMATCH', 'O provedor devolveu uma cobrança de outra conta.');
            }
        }
        foreach ($payments as $p) {
            $this->upsertInvoiceFromPayment($s, $p, 'SUBSCRIPTION', $this->description($s->plan, $s->cycle));
            $this->applyRemotePayment($p);
        }
        self::saveSub($s->id, ['asaasStatus' => $remote ? (! empty($remote['deleted']) ? 'INACTIVE' : ($remote['status'] ?? null)) : 'INACTIVE', 'lastSyncedAt' => Carbon::now()]);
        $this->audit->log(['action' => 'subscription.sync', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'after' => ['remoteStatus' => $remote['status'] ?? null, 'payments' => count($payments)]]);

        return $this->subscriptionView($this->load($tenantId));
    }

    /** @param array<string, mixed> $input */
    public function adminCheckout(string $tenantId, array $input): array
    {
        $result = $this->checkout($input, $tenantId, 'ADMIN');
        $invoiceUrl = $result['invoice']['invoiceUrl'] ?? null;
        if (! Js::truthy($invoiceUrl)) {
            return $result + ['emailQueued' => false];
        }
        $afterCommit = new ArrayObject;
        Db::adminTx(fn () => $this->lifecycle->notifyBillingCustomer($tenantId, $input['customer']['email'], $invoiceUrl, new NotificationTransaction($afterCommit, "admin-checkout:{$result['invoice']['id']}")));
        self::flush($afterCommit, 'E-mail preservado na fila durável');

        return $result + ['emailQueued' => true];
    }

    /** Enfileira, depois do commit, os e-mails gravados na transação. @param ArrayObject<int, callable> $afterCommit */
    public static function flush(ArrayObject $afterCommit, string $label = 'E-mail na fila durável'): void
    {
        foreach ($afterCommit as $enqueue) {
            try {
                $enqueue();
            } catch (Throwable $e) {
                Log::warning("$label: ".$e->getMessage());
            }
        }
    }

    public function retryCheckout(string $tenantId): array
    {
        $s = $this->load($tenantId);
        if ($s->status !== 'PENDING_PAYMENT') {
            throw Errors::conflict('NO_PENDING_CHECKOUT', 'Não há contratação pendente para retomar.');
        }
        $saved = is_array($s->billingCustomer) ? $s->billingCustomer : [];
        $customer = array_merge($saved, ['name' => $s->tenant->name, 'cpfCnpj' => $s->tenant->document, 'email' => $s->tenant->email ?? ($saved['email'] ?? null)]);
        $parsed = Schemas::billingCustomer()->safeParse($customer);
        if (! $parsed['success']) {
            throw Errors::validation(array_map(static fn ($i) => ['path' => 'customer.'.$i['path'], 'message' => $i['message']], $parsed['error']->fieldErrors()));
        }

        return $this->adminCheckout($tenantId, ['planCode' => $s->plan->code, 'cycle' => $s->cycle, 'billingType' => Schemas::planBillingType($s->billingType), 'customer' => $parsed['data']]);
    }

    // ------------------------------------------------------------------ crons

    /** @param list<array<string, mixed>>|null $prices */
    public function scheduleReprice(string $tenantId, string $planId, ?array $prices = null, ?string $runId = null, ?int $expectedVersion = null): bool
    {
        return $this->withLock($tenantId, function () use ($tenantId, $planId, $prices, $runId, $expectedVersion) {
            $s = $this->load($tenantId);
            if ($runId && AuditLog::admin()->where('action', 'subscription.reprice.schedule')->where('entityId', $s->id)->whereRaw('"after"->>\'runId\' = ?', [$runId])->exists()) {
                return true;
            }
            if ($expectedVersion !== null && $s->planVersion !== $expectedVersion) {
                return false;
            }
            if ($s->planId !== $planId || $s->customPrice !== null || $s->isComplimentary || Js::truthy($s->pendingPlanId) || Js::truthy($s->pendingCycle) || $s->pendingChangeAt || $s->cancelAt
                || ! in_array($s->status, ['ACTIVE', 'PAST_DUE'], true)) {
                return false;
            }
            $value = B::planPrice($prices !== null ? ['prices' => $prices] : $s->plan, $s->cycle);
            if ($value === null) {
                throw Errors::conflict('PLAN_CYCLE_UNAVAILABLE', 'O ciclo contratado não está disponível no catálogo.');
            }
            if ($value > 0 && ! Js::truthy($s->asaasSubscriptionId)) {
                return false;
            }
            $at = $s->currentPeriodEnd ?? Carbon::now();
            if (Js::truthy($s->asaasSubscriptionId)) {
                $this->updateRemoteValue($this->asaas()->platform(), $s, $value, $s->cycle, $s->plan, B::isoOf($at));
            }
            Db::adminTx(function () use ($s, $planId, $at, $value, $runId, $tenantId) {
                self::saveSub($s->id, ['pendingPlanId' => $planId, 'pendingCycle' => $s->cycle, 'pendingChangeAt' => $at, 'pendingPrice' => B::fixed2($value), 'pendingCustomPrice' => null]);
                $this->audit->log(['action' => 'subscription.reprice.schedule', 'entity' => 'Subscription', 'entityId' => $s->id, 'tenantId' => $tenantId, 'after' => ['runId' => $runId, 'value' => B::fixed2($value), 'effectiveAt' => $at]]);
            });

            return true;
        });
    }

    /** `subscriptions.applyScheduled` (00:20): mudanças agendadas e cancelamentos com cancelAt atingido. */
    public function applyScheduled(): array
    {
        $now = Carbon::now();
        $changed = 0;
        $canceled = 0;
        $due = Subscription::admin()->where('pendingChangeAt', '<=', $now)->where(static fn ($w) => $w->whereNotNull('pendingPlanId')->orWhereNotNull('pendingCycle'))->where('status', '!=', 'CANCELED')->get(['id', 'tenantId']);
        foreach ($due as $row) {
            try {
                $this->withLock($row->tenantId, function () use ($row, $now, &$changed) {
                    $full = $this->load($row->tenantId);
                    if (! $full->pendingChangeAt || $full->pendingChangeAt->gt($now) || $full->status === 'CANCELED' || $full->cancelAt) {
                        return;
                    }
                    $plan = Js::truthy($full->pendingPlanId) ? Plan::admin()->with('prices')->find($full->pendingPlanId) : $full->plan;
                    if (! $plan) {
                        throw Errors::conflict('PLAN_UNAVAILABLE', 'O plano da mudança agendada não está disponível.');
                    }
                    $cycle = $full->pendingCycle ?? $full->cycle;
                    $value = $full->pendingPrice !== null ? (float) Js::number($full->pendingPrice) : B::planPrice($plan, $cycle);
                    if ($value === null) {
                        throw Errors::conflict('PLAN_CYCLE_UNAVAILABLE', 'O ciclo da mudança agendada não está disponível.');
                    }
                    if (Js::truthy($full->asaasSubscriptionId) && ! $full->isComplimentary) {
                        $this->updateRemoteValue($this->asaas()->platform(), $full, $value, $cycle, $plan, B::isoOf($full->pendingChangeAt));
                    }
                    Db::adminTx(function () use ($full, $plan, $cycle, $value) {
                        self::saveSub($full->id, [
                            'planId' => $plan->id, 'cycle' => $cycle, 'contractedPrice' => B::fixed2($value), 'planVersion' => self::planVersionUp(),
                            'customPrice' => $full->pendingCustomPrice, 'lastAsaasOpAt' => Carbon::now(),
                        ] + self::PENDING_CLEAR);
                        Ctx::asSystem(fn () => $this->audit->log([
                            'action' => 'subscription.plan.change', 'entity' => 'Subscription', 'entityId' => $full->id, 'tenantId' => $full->tenantId,
                            'before' => ['planCode' => $full->plan->code, 'cycle' => $full->cycle],
                            'after' => ['planCode' => $plan->code, 'cycle' => $cycle, 'when' => 'SCHEDULED', 'deltaMrr' => B::round2(($cycle === 'YEARLY' ? $value / 12 : $value) - B::monthlyValue($full, $full->plan))],
                        ]));
                    });
                    $this->syncMonitoringQuota($full->tenantId);
                    $changed++;
                });
            } catch (Throwable $e) {
                Log::error("applyScheduled {$row->id}: ".$e->getMessage());
            }
        }
        $toCancel = Subscription::admin()->where('cancelAt', '<=', $now)->where('status', '!=', 'CANCELED')->get(['id', 'cancelReason']);
        foreach ($toCancel as $row) {
            try {
                $this->applyCancellation($row->id, $row->cancelReason ?? 'Cancelamento ao fim do período');
                $canceled++;
            } catch (Throwable $e) {
                Log::error("cancel {$row->id}: ".$e->getMessage());
            }
        }

        return ['changed' => $changed, 'canceled' => $canceled];
    }

    /**
     * `trial.expire` (00:30): o escritório continua TRIAL mas em somente leitura (o guard trata trial vencido) e o titular recebe
     * e-mail uma única vez. Com plano de fallback gratuito configurado, troca para ele e ativa (doc 05 §5.2).
     */
    public function expireTrials(): array
    {
        $bg = $this->billingGeneral();
        $fallback = Js::truthy($bg['trialFallbackPlanCode']) ? Plan::admin()->with('prices')->where('code', $bg['trialFallbackPlanCode'])->first() : null;
        $freeFallback = (bool) $fallback?->isActive && B::planPrice($fallback, 'MONTHLY') === 0.0;
        $cutoff = Carbon::now();
        $cursor = null;
        $expired = 0;
        $notified = 0;
        $failed = 0;
        while (true) {
            $query = Tenant::admin()->where('status', 'TRIAL')->where('trialEndsAt', '<', $cutoff)->whereNull('deletedAt')->orderBy('id')->limit(500);
            if ($cursor !== null) {
                $query->where('id', '>', $cursor);
            }
            $batch = $query->get(['id', 'name']);
            if ($batch->isEmpty()) {
                break;
            }
            $expired += $batch->count();
            $cursor = $batch->last()->id;
            foreach ($batch as $t) {
                try {
                    $afterCommit = new ArrayObject;
                    $processed = Db::adminTx(function () use ($t, $cutoff, $fallback, $freeFallback, $afterCommit) {
                        Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', [$t->id.':trial-expiry']);
                        $current = Tenant::admin()->with('subscription')->find($t->id);
                        if (! $current || $current->status !== 'TRIAL' || ! $current->trialEndsAt || $current->trialEndsAt->gte($cutoff) || $current->subscription?->status === 'PENDING_PAYMENT') {
                            return false;
                        }
                        if (AuditLog::admin()->where('action', 'tenant.trial.expired')->where('entityId', $t->id)->where('createdAt', '>=', $current->trialEndsAt)->exists()) {
                            return false;
                        }
                        if ($freeFallback && $current->subscription) {
                            self::saveSub($current->subscription->id, [
                                'planId' => $fallback->id, 'cycle' => 'MONTHLY', 'status' => 'ACTIVE', 'isComplimentary' => false, 'customPrice' => null, 'contractedPrice' => '0.00',
                                'planVersion' => self::planVersionUp(),
                            ] + self::PENDING_CLEAR);
                            $this->lifecycle->transition($t->id, 'ACTIVE', 'TRIAL_FALLBACK');
                        } else {
                            $this->lifecycle->notifyTenantAdmins(
                                $t->id, 'trial-expired', 'Seu teste grátis terminou — Orvya', 'Seu teste grátis terminou',
                                '<p>O teste grátis do escritório <strong>'.$this->lifecycle->esc($t->name).'</strong> terminou.</p><p>Acesse a gestão do plano para conferir as opções de contratação e as condições de acesso. Para esclarecer a conservação dos dados ou solicitar uma exportação, fale com o suporte.</p>',
                                ['label' => 'Consultar planos', 'url' => $this->lifecycle->planUrl()],
                                new NotificationTransaction($afterCommit, "trial-expired:{$t->id}:".self::iso($current->trialEndsAt)),
                            );
                        }
                        $this->audit->log(['action' => 'tenant.trial.expired', 'entity' => 'Tenant', 'entityId' => $t->id, 'tenantId' => $t->id, 'after' => ['readOnly' => ! $freeFallback, 'fallbackPlan' => $fallback?->code]]);

                        return true;
                    });
                    self::flush($afterCommit);
                    if ($processed) {
                        $notified++;
                    }
                } catch (Throwable $e) {
                    $failed++;
                    Log::error("trial.expire {$t->id}: ".$e->getMessage());
                }
            }
        }

        return ['expired' => $expired, 'notified' => $notified, 'failed' => $failed];
    }

    /** `limits.expire` (00:40): remove limites customizados vencidos (doc 05 §4.12). */
    public function expireCustomLimits(): array
    {
        $tenants = Tenant::admin()->whereNotNull('customLimits')->get(['id', 'customLimits']);
        $n = 0;
        $failed = 0;
        foreach ($tenants as $t) {
            $cl = is_array($t->customLimits) ? $t->customLimits : [];
            $now = Carbon::now();
            $kept = array_filter($cl, static fn ($v) => is_array($v) && (! Js::truthy($v['expiresAt'] ?? null) || Carbon::parse((string) $v['expiresAt'])->gt($now)));
            if (count($kept) === count($cl)) {
                continue;
            }
            // Isolado por escritório (REL-06).
            try {
                Tenant::admin()->findOrFail($t->id)->update(['customLimits' => $kept !== [] ? $kept : null]);
                $this->audit->log(['action' => 'tenant.limits.expire', 'entity' => 'Tenant', 'entityId' => $t->id, 'tenantId' => $t->id, 'before' => Js::obj($cl), 'after' => Js::obj($kept)]);
                $this->syncMonitoringQuota($t->id);
                $n++;
            } catch (Throwable $e) {
                $failed++;
                Log::error("limits.expire {$t->id}: ".$e->getMessage());
            }
        }

        return ['updated' => $n, 'failed' => $failed];
    }

    public function brl(mixed $value): string
    {
        return Money::formatBRL($value);
    }
}
