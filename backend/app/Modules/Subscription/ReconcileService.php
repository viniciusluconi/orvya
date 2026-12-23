<?php

namespace App\Modules\Subscription;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\SettingsService;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\Bill;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Models\PlatformInvoice;
use App\Models\ReconciliationItem;
use App\Models\ReconciliationRun;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Conciliação diária (doc 06 §A.7): compara faturas locais × cobranças no Asaas e corrige pelo pipeline único. */
class ReconcileService
{
    public function __construct(
        private SettingsService $settings,
        private AuditService $audit,
        private JobsService $jobs,
    ) {}

    private function asaas(): AsaasService
    {
        return app(AsaasService::class);
    }

    private function webhooks(): WebhooksService
    {
        return app(WebhooksService::class);
    }

    private function charges(): ChargeProviderRegistry
    {
        return app(ChargeProviderRegistry::class);
    }

    /** @param array<string, mixed> $payment */
    private function synthetic(string $scope, string $event, array $payment, ?string $tenantId = null, ?string $accountId = null, string $provider = 'ASAAS'): mixed
    {
        return $this->webhooks()->ingest([
            'scope' => $scope, 'provider' => "{$provider}_RECONCILE", 'tenantId' => $tenantId, 'accountId' => $accountId,
            'payload' => TenantAsaasService::simulatedPayload($event, $payment, 'evt_rec'),
        ], ['inline' => 'await']);
    }

    /** Cria o run (409 se já houver um em execução no escopo) e executa. @param array{async?: bool} $opts */
    public function start(string $scope, array $opts = []): ReconciliationRun
    {
        $running = ReconciliationRun::admin()->where('scope', $scope)->where('status', 'RUNNING')->where('startedAt', '>', Carbon::createFromTimestampMs(Js::now() - 3600000)->utc())->first();
        if ($running) {
            throw Errors::conflict('RECONCILE_RUNNING', 'Já existe uma conciliação em andamento.');
        }
        $run = ReconciliationRun::admin()->create(['scope' => $scope, 'status' => 'RUNNING']);
        if (Js::truthy(Ctx::get()->userId ?? null)) {
            $this->audit->log(['action' => 'billing.reconcile.start', 'entity' => 'ReconciliationRun', 'entityId' => $run->id, 'tenantId' => null, 'after' => ['scope' => $scope]]);
        }
        if (! empty($opts['async'])) {
            // `setImmediate` do original: a execução sai da requisição pela fila. Sem fila, conclui aqui em vez de deixar o run travado.
            try {
                $this->jobs->enqueue('asaas.reconcile.run', ['runId' => $run->id, 'scope' => $scope]);
            } catch (Throwable $e) {
                Log::warning("Conciliação {$run->id} sem fila, executada na requisição: ".$e->getMessage());

                return $this->execute($run->id, $scope);
            }

            return $run;
        }

        return $this->execute($run->id, $scope);
    }

    public function run(string $scope): ReconciliationRun
    {
        return $this->start($scope);
    }

    public function execute(string $runId, string $scope): ReconciliationRun
    {
        $saved = $this->settings->get('billing.reconcile', []);
        $autoFix = (is_array($saved) ? ($saved['autoFix'] ?? null) : null) !== false;
        $totals = ['checked' => 0, 'divergences' => 0, 'autoFixed' => 0, 'open' => 0];
        $add = function (array $it) use (&$totals, $autoFix, $runId): void {
            $totals['divergences']++;
            $status = 'OPEN';
            if ($autoFix && isset($it['fix'])) {
                try {
                    $it['fix']();
                    $status = 'AUTO_FIXED';
                    $totals['autoFixed']++;
                } catch (Throwable $e) {
                    Log::warning("autoFix falhou ({$it['type']} ".($it['asaasPaymentId'] ?? '').'): '.$e->getMessage());
                }
            }
            if ($status === 'OPEN') {
                $totals['open']++;
            }
            ReconciliationItem::admin()->create([
                'runId' => $runId, 'tenantId' => $it['tenantId'] ?? null, 'type' => $it['type'], 'asaasPaymentId' => $it['asaasPaymentId'] ?? null, 'localRef' => $it['localRef'] ?? null,
                'localSnapshot' => $it['local'] ?? null, 'remoteSnapshot' => $it['remote'] ?? null, 'status' => $status, 'resolvedAt' => $status === 'AUTO_FIXED' ? Carbon::now() : null,
            ]);
        };
        $run = ReconciliationRun::admin()->findOrFail($runId);
        try {
            if ($scope === 'PLATFORM') {
                $this->platform($totals, $add);
            } else {
                $this->tenants($totals, $add);
            }
            $run->update(['status' => 'DONE', 'finishedAt' => Carbon::now(), 'totals' => $totals]);
        } catch (Throwable $e) {
            Log::error("Conciliação $runId falhou: ".$e->getMessage());
            $run->update(['status' => 'FAILED', 'finishedAt' => Carbon::now(), 'totals' => $totals, 'error' => mb_substr($e->getMessage(), 0, 1000)]);
        }

        return $run;
    }

    /** @param array<string, int> $totals */
    private function platform(array &$totals, callable $add): void
    {
        $gw = $this->asaas()->platform();
        $today = B::todaySP();
        $from = B::addDaysIso($today, -60);
        $to = B::addDaysIso($today, 45);
        $remote = B::arrList($gw->listPayments(['dueFrom' => $from, 'dueTo' => $to]));
        $remoteIds = array_flip(array_column($remote, 'id'));
        $local = PlatformInvoice::admin()->whereNotNull('asaasPaymentId')->where('dueDate', '>=', B::dateOf($from))->where('dueDate', '<=', B::dateOf($to))->get();
        $localById = $local->keyBy('asaasPaymentId');
        $snap = static fn (PlatformInvoice $i) => ['status' => $i->status, 'value' => (string) $i->value, 'dueDate' => B::isoOf($i->dueDate)];
        $rsnap = static fn (array $p) => ['status' => $p['status'] ?? null, 'value' => B::fixed2($p['value'] ?? null), 'dueDate' => $p['dueDate'] ?? null, 'deleted' => ! empty($p['deleted']), 'subscription' => $p['subscription'] ?? null];

        foreach ($remote as $p) {
            $totals['checked']++;
            $inv = $localById[$p['id']] ?? null;
            if (! $inv) {
                if (! empty($p['deleted'])) {
                    continue;
                }
                $ref = (string) ($p['externalReference'] ?? '');
                $known = (Js::truthy($p['subscription'] ?? null) && Subscription::admin()->where('asaasSubscriptionId', $p['subscription'])->exists())
                    || (str_starts_with($ref, 'sub:') && Subscription::admin()->where('id', substr($ref, 4))->exists())
                    || (str_starts_with($ref, 'inv:') && PlatformInvoice::admin()->where('id', substr($ref, 4))->exists());
                if (! $known) {
                    continue; // Cobrança de outra origem na conta.
                }
                $add([
                    'type' => 'MISSING_LOCAL', 'asaasPaymentId' => $p['id'], 'remote' => $rsnap($p),
                    'fix' => function () use ($p) {
                        $this->synthetic('PLATFORM', 'PAYMENT_CREATED', $p);
                        $target = B::mapRemoteStatus($p['status'] ?? null);
                        if (Js::truthy($target) && $target !== 'PENDING') {
                            $this->synthetic('PLATFORM', B::eventForStatus($target), $p);
                        }
                    },
                ]);

                continue;
            }
            if (! empty($p['deleted'])) {
                if ($inv->status !== 'CANCELED' && ! B::isPaid($inv->status)) {
                    $add(['type' => 'MISSING_REMOTE', 'tenantId' => $inv->tenantId, 'asaasPaymentId' => $p['id'], 'localRef' => $inv->id, 'local' => $snap($inv), 'remote' => $rsnap($p), 'fix' => fn () => $this->synthetic('PLATFORM', 'PAYMENT_DELETED', array_merge($p, ['status' => 'DELETED']))]);
                }

                continue;
            }
            $target = B::mapRemoteStatus($p['status'] ?? null);
            if (! Js::truthy($target)) {
                $add(['type' => 'UNKNOWN_STATUS', 'tenantId' => $inv->tenantId, 'asaasPaymentId' => $p['id'], 'localRef' => $inv->id, 'local' => $snap($inv), 'remote' => $rsnap($p)]);

                continue;
            }
            if ($target !== $inv->status) {
                $higher = (B::PRECEDENCE[$target] ?? -1) > (B::PRECEDENCE[$inv->status] ?? -1) || ($target === 'CANCELED' && ! B::isPaid($inv->status));
                $add(['type' => 'STATUS_MISMATCH', 'tenantId' => $inv->tenantId, 'asaasPaymentId' => $p['id'], 'localRef' => $inv->id, 'local' => $snap($inv), 'remote' => $rsnap($p)] + ($higher ? ['fix' => fn () => $this->synthetic('PLATFORM', B::eventForStatus($target), $p)] : []));
            }
            $valueDiffers = B::cents($p['value'] ?? 0) !== B::cents($inv->value);
            if ($valueDiffers || ($p['dueDate'] ?? null) !== B::isoOf($inv->dueDate)) {
                $add(['type' => $valueDiffers ? 'VALUE_MISMATCH' : 'DUE_DATE_MISMATCH', 'tenantId' => $inv->tenantId, 'asaasPaymentId' => $p['id'], 'localRef' => $inv->id, 'local' => $snap($inv), 'remote' => $rsnap($p), 'fix' => fn () => $this->synthetic('PLATFORM', 'PAYMENT_UPDATED', $p)]);
            }
        }
        foreach ($local as $inv) {
            if (isset($remoteIds[$inv->asaasPaymentId]) || $inv->status === 'CANCELED') {
                continue;
            }
            $totals['checked']++;
            $r = B::arr($gw->getPayment($inv->asaasPaymentId));
            if ($r && empty($r['deleted'])) {
                continue; // Fora da janela de vencimento remota.
            }
            if (B::isPaid($inv->status)) {
                $add(['type' => 'MISSING_REMOTE', 'tenantId' => $inv->tenantId, 'asaasPaymentId' => $inv->asaasPaymentId, 'localRef' => $inv->id, 'local' => $snap($inv), 'remote' => $r ? $rsnap($r) : null]);

                continue;
            }
            $ghost = ['id' => $inv->asaasPaymentId, 'customer' => '', 'value' => (float) Js::number($inv->value), 'billingType' => $inv->billingType ?? 'UNDEFINED', 'status' => 'DELETED', 'dueDate' => B::isoOf($inv->dueDate), 'deleted' => true];
            $add(['type' => 'MISSING_REMOTE', 'tenantId' => $inv->tenantId, 'asaasPaymentId' => $inv->asaasPaymentId, 'localRef' => $inv->id, 'local' => $snap($inv), 'remote' => $r ? $rsnap($r) : null, 'fix' => fn () => $this->synthetic('PLATFORM', 'PAYMENT_DELETED', $ghost)]);
        }
        // Assinaturas: local ACTIVE × remota INACTIVE/inexistente (manual).
        $subs = Subscription::admin()->whereNotNull('asaasSubscriptionId')->whereIn('status', ['ACTIVE', 'PAST_DUE', 'PENDING_PAYMENT'])->whereNull('cancelAt')->with('plan.prices')->get();
        foreach ($subs as $s) {
            $totals['checked']++;
            $r = B::arr($gw->getSubscription($s->asaasSubscriptionId));
            if ($r && empty($r['deleted']) && ($r['status'] ?? null) === 'INACTIVE' && self::nothingToCharge($s)) {
                continue;
            }
            if (! $r || ! empty($r['deleted']) || ($r['status'] ?? null) !== 'ACTIVE') {
                $add(['type' => 'SUBSCRIPTION_MISMATCH', 'tenantId' => $s->tenantId, 'localRef' => $s->id, 'local' => ['status' => $s->status, 'asaasSubscriptionId' => $s->asaasSubscriptionId], 'remote' => $r ? ['status' => $r['status'] ?? null, 'deleted' => ! empty($r['deleted'])] : null]);
            }
        }
    }

    /** Sem valor a cobrar, agora ou a partir da mudança agendada, a recorrência fica parada de propósito e volta com o plano pago. */
    private static function nothingToCharge(Subscription $s): bool
    {
        return B::subscriptionValue($s, $s->plan) == 0 || ($s->pendingChangeAt && $s->pendingPrice !== null && B::cents($s->pendingPrice) === 0);
    }

    /** A2: corrige apenas status das cobranças dos escritórios (doc 06 §A.7 item 6). @param array<string, int> $totals */
    private function tenants(array &$totals, callable $add): void
    {
        $since = B::addDaysIso(B::todaySP(), -60);
        foreach (FinancialAccount::admin()->where('chargeEnabled', true)->get() as $a) {
            try {
                $gw = $this->charges()->forAccount($a);
            } catch (Throwable) {
                continue;
            }
            try {
                $remote = B::arrList($gw->listPayments(['dueFrom' => $since]));
            } catch (Throwable) {
                $remote = [];
            }
            foreach ($remote as $p) {
                $ref = (string) ($p['externalReference'] ?? '');
                if (! str_starts_with($ref, 'entry:') && ! str_starts_with($ref, 'bill:')) {
                    continue;
                }
                $totals['checked']++;
                $local = str_starts_with($ref, 'entry:')
                    ? FinancialEntry::admin()->where('tenantId', $a->tenantId)->where('id', substr($ref, 6))->first(['id', 'chargeStatus'])
                    : Bill::admin()->where('tenantId', $a->tenantId)->where('id', substr($ref, 5))->first(['id', 'chargeStatus']);
                if (! $local) {
                    continue;
                }
                $deleted = ! empty($p['deleted']);
                $target = $deleted ? 'CANCELED' : ($p['status'] ?? null);
                $current = $local->chargeStatus;
                if (($current ?? 'PENDING') === $target || ($current === 'CANCELED' && $deleted)) {
                    continue;
                }
                $higher = (B::PRECEDENCE[$target] ?? -1) > (B::PRECEDENCE[$current ?? 'PENDING'] ?? -1);
                $item = [
                    'type' => 'STATUS_MISMATCH', 'tenantId' => $a->tenantId, 'asaasPaymentId' => $p['id'], 'localRef' => $local->id, 'local' => ['status' => $current],
                    'remote' => ['status' => $p['status'] ?? null, 'value' => $p['value'] ?? null, 'dueDate' => $p['dueDate'] ?? null, 'deleted' => $deleted, 'accountId' => $a->id],
                ];
                if ($higher) {
                    $item['fix'] = fn () => $this->synthetic('TENANT', $deleted ? 'PAYMENT_DELETED' : B::eventForStatus($target), $p, $a->tenantId, $a->id, ChargeProviderRegistry::providerOf($a));
                }
                $add($item);
            }
        }
    }

    /** @param array<string, string> $q */
    public function runs(array $q): array
    {
        ['page' => $page, 'pageSize' => $pageSize, 'skip' => $skip, 'take' => $take] = Pagination::adminPaging($q);
        $data = ReconciliationRun::admin()->orderBy('startedAt', 'desc')->offset($skip)->limit($take)->get()->all();

        return ['data' => $data, 'page' => $page, 'pageSize' => $pageSize, 'total' => ReconciliationRun::admin()->count()];
    }

    /** @param array<string, string> $q */
    public function items(array $q): array
    {
        ['page' => $page, 'pageSize' => $pageSize, 'skip' => $skip, 'take' => $take] = Pagination::adminPaging($q);
        $where = static function ($w) use ($q) {
            if (Js::truthy($q['runId'] ?? null)) {
                $w->where('runId', $q['runId']);
            }
            if (Js::truthy($q['status'] ?? null) && $q['status'] !== 'ALL') {
                $w->whereIn('status', explode(',', $q['status']));
            }
            if (Js::truthy($q['tenantId'] ?? null)) {
                $w->where('tenantId', $q['tenantId']);
            }
            if (Js::truthy($q['type'] ?? null)) {
                $w->whereIn('type', explode(',', $q['type']));
            }
        };
        $rows = ReconciliationItem::admin()->where($where)->orderBy('createdAt', 'desc')->offset($skip)->limit($take)->get();
        $total = ReconciliationItem::admin()->where($where)->count();
        $tenants = Tenant::admin()->whereIn('id', $rows->pluck('tenantId')->filter()->values()->all())->get(['id', 'name'])->keyBy('id');

        return [
            'data' => $rows->map(static function (ReconciliationItem $r) use ($tenants) {
                $t = $tenants[$r->tenantId] ?? null;

                return $r->attributesToArray() + ['tenant' => $t ? ['id' => $t->id, 'name' => $t->name] : null];
            })->values()->all(),
            'page' => $page, 'pageSize' => $pageSize, 'total' => $total,
        ];
    }

    public function resolve(string $id, string $action, ?string $note = null): ReconciliationItem
    {
        $it = ReconciliationItem::admin()->find($id);
        if (! $it) {
            throw Errors::notFound('Divergência não encontrada.');
        }
        if ($it->status !== 'OPEN') {
            throw Errors::conflict('ALREADY_RESOLVED', 'Esta divergência já foi resolvida.');
        }
        if ($action === 'APPLY_REMOTE') {
            if (! Js::truthy($it->asaasPaymentId)) {
                throw Errors::conflict('CANNOT_APPLY', 'Divergência de assinatura deve ser tratada manualmente (sincronize a assinatura).');
            }
            $run = ReconciliationRun::admin()->find($it->runId);
            if ($run?->scope === 'TENANTS') {
                $accId = is_array($it->remoteSnapshot) ? ($it->remoteSnapshot['accountId'] ?? null) : null;
                $a = Js::truthy($accId) ? FinancialAccount::admin()->find($accId) : null;
                $p = $a ? B::arr($this->charges()->forAccount($a)->getPayment($it->asaasPaymentId)) : null;
                if (! $p) {
                    throw Errors::notFound('Cobrança não encontrada no provedor da conta.');
                }
                $this->synthetic('TENANT', ! empty($p['deleted']) ? 'PAYMENT_DELETED' : B::eventForStatus($p['status'] ?? null), $p, $it->tenantId, $accId, ChargeProviderRegistry::providerOf($a));
            } else {
                $p = B::arr($this->asaas()->platform()->getPayment($it->asaasPaymentId));
                if (! $p || ! empty($p['deleted'])) {
                    $inv = PlatformInvoice::admin()->where('asaasPaymentId', $it->asaasPaymentId)->first();
                    if ($inv) {
                        $this->synthetic('PLATFORM', 'PAYMENT_DELETED', ['id' => $it->asaasPaymentId, 'customer' => '', 'value' => (float) Js::number($inv->value), 'billingType' => $inv->billingType ?? 'UNDEFINED', 'status' => 'DELETED', 'dueDate' => B::isoOf($inv->dueDate), 'deleted' => true]);
                    }
                } else {
                    if (! PlatformInvoice::admin()->where('asaasPaymentId', $p['id'])->exists()) {
                        $this->synthetic('PLATFORM', 'PAYMENT_CREATED', $p);
                    }
                    $this->synthetic('PLATFORM', 'PAYMENT_UPDATED', $p);
                    $target = B::mapRemoteStatus($p['status'] ?? null);
                    if (Js::truthy($target)) {
                        $this->synthetic('PLATFORM', B::eventForStatus($target), $p);
                    }
                }
            }
        }
        $it->update(['status' => $action === 'APPLY_REMOTE' ? 'APPLIED' : 'IGNORED', 'resolvedById' => Ctx::get()->userId ?? null, 'resolvedAt' => Carbon::now(), 'note' => $note]);
        $this->audit->log(['action' => 'billing.reconcile.resolve', 'entity' => 'ReconciliationItem', 'entityId' => $id, 'tenantId' => $it->tenantId, 'after' => ['action' => $action, 'note' => $note]]);
        $open = ReconciliationItem::admin()->where('runId', $it->runId)->where('status', 'OPEN')->count();
        $run = ReconciliationRun::admin()->find($it->runId);
        if ($run) {
            $run->update(['totals' => array_merge(is_array($run->totals) ? $run->totals : [], ['open' => $open])]);
        }

        return $it;
    }
}
