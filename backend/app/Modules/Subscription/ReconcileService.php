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
use App\Models\WebhookEvent;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Subscription\BillingUtil as B;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/** Conciliação diária (doc 06 §A.7): compara faturas locais × cobranças no Asaas e corrige pelo pipeline único. */
class ReconcileService
{
    /** Vencimentos que a conferência das cobranças dos escritórios alcança, em dias para trás. */
    public const CHARGE_DAYS = 60;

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
        $totals = ['checked' => 0, 'divergences' => 0, 'autoFixed' => 0, 'open' => 0, 'skipped' => 0];
        $seen = [];
        $add = function (array $it) use (&$totals, &$seen, $autoFix, $runId): void {
            $totals['checked']++;
            $ref = $it['asaasPaymentId'] ?? $it['localRef'];
            $types = array_values(array_diff($it['types'], $this->ignored($it)));
            $left = $types;
            if ($autoFix && $types !== [] && isset($it['fix'])) {
                try {
                    $it['fix']();
                    // O evento pode ser recusado ou não mudar nada: só está corrigido o que não diverge mais.
                    $left = $it['recheck']();
                } catch (Throwable $e) {
                    Log::warning('autoFix falhou ('.implode(', ', $types)." $ref): ".$e->getMessage());
                }
            }
            foreach (array_unique([...$types, ...$left]) as $type) {
                $status = in_array($type, $left, true) ? 'OPEN' : 'AUTO_FIXED';
                $totals['divergences']++;
                $totals[$status === 'OPEN' ? 'open' : 'autoFixed']++;
                $this->record($runId, $type, $status, $it);
            }
            $seen[$ref] = [...$it['types'], ...$left];
        };
        $run = ReconciliationRun::admin()->findOrFail($runId);
        try {
            $failed = $scope === 'PLATFORM' ? $this->platform($add) : $this->tenants($totals, $add);
            $this->closeSettled($seen);
            $run->update(['status' => $failed === [] ? 'DONE' : 'DONE_WITH_ERRORS', 'finishedAt' => Carbon::now(), 'totals' => $totals, 'error' => $failed === [] ? null : mb_substr((count($failed) === 1 ? '1 conta não foi conferida' : count($failed).' contas não foram conferidas').', porque a consulta ao provedor falhou: '.implode('; ', $failed).'.', 0, 1000)]);
        } catch (Throwable $e) {
            Log::error("Conciliação $runId falhou: ".$e->getMessage());
            $run->update(['status' => 'FAILED', 'finishedAt' => Carbon::now(), 'totals' => $totals, 'error' => mb_substr($e->getMessage(), 0, 1000)]);
        }

        return $run;
    }

    /** @param array<string, mixed> $it @return Builder<ReconciliationItem> itens do mesmo caso, em qualquer conferência */
    private static function sameCase(array $it): Builder
    {
        return ReconciliationItem::admin()->where(isset($it['asaasPaymentId']) ? 'asaasPaymentId' : 'localRef', $it['asaasPaymentId'] ?? $it['localRef']);
    }

    /**
     * Divergências que uma pessoa já decidiu ignorar: só voltam a aparecer se os dados mudarem ou se elas sumirem e se repetirem.
     *
     * @param  array<string, mixed>  $it
     * @return list<string>
     */
    private function ignored(array $it): array
    {
        if ($it['types'] === []) {
            return [];
        }
        $last = self::sameCase($it)->whereIn('type', $it['types'])->orderBy('createdAt')->orderBy('id')->get()->keyBy('type');

        return $last->filter(static fn ($i) => $i->status === 'IGNORED' && $i->localSnapshot == ($it['local'] ?? null) && $i->remoteSnapshot == ($it['remote'] ?? null))->keys()->all();
    }

    /** Uma linha por caso: a divergência que continua aberta passa para esta conferência, em vez de se repetir. @param array<string, mixed> $it */
    private function record(string $runId, string $type, string $status, array $it): void
    {
        $data = [
            'runId' => $runId, 'tenantId' => $it['tenantId'] ?? null, 'type' => $type, 'asaasPaymentId' => $it['asaasPaymentId'] ?? null, 'localRef' => $it['localRef'] ?? null,
            'localSnapshot' => $it['local'] ?? null, 'remoteSnapshot' => $it['remote'] ?? null, 'status' => $status, 'resolvedAt' => $status === 'AUTO_FIXED' ? Carbon::now() : null,
        ];
        $open = self::sameCase($it)->where('type', $type)->where('status', 'OPEN')->orderByDesc('createdAt')->get();
        $current = $open->shift();
        $runs = [$current?->runId, ...$open->pluck('runId')->all()];
        $current ? $current->update($data) : ReconciliationItem::admin()->create($data);
        foreach ($open as $repeated) {
            $repeated->update(['status' => 'IGNORED', 'resolvedAt' => Carbon::now(), 'note' => 'Repetida: o caso segue na conferência mais recente.']);
        }
        $this->recount($runs);
    }

    /**
     * Divergência que esta conferência reviu e não encontrou mais: a aberta se encerra, e a ignorada deixa de valer para
     * a próxima vez que acontecer (a marca nos dados daqui faz `ignored()` não a reconhecer mais).
     *
     * @param  array<string, list<string>>  $seen  tipos encontrados por cobrança ou assinatura
     */
    private function closeSettled(array $seen): void
    {
        $runs = [];
        $items = ReconciliationItem::admin()->where(static fn ($w) => $w->where('status', 'OPEN')
            ->orWhere(static fn ($o) => $o->where('status', 'IGNORED')->whereRaw('"localSnapshot"->>\'settledAt\' IS NULL')))
            ->get(['id', 'runId', 'type', 'asaasPaymentId', 'localRef', 'status', 'localSnapshot']);
        foreach ($items as $i) {
            $types = $seen[$i->asaasPaymentId ?? $i->localRef] ?? null;
            if ($types === null || in_array($i->type, $types, true)) {
                continue;
            }
            if ($i->status === 'IGNORED') {
                $i->update(['localSnapshot' => (is_array($i->localSnapshot) ? $i->localSnapshot : []) + ['settledAt' => Js::isoFromMs(Js::now())]]);
            } else {
                $i->update(['status' => 'AUTO_FIXED', 'resolvedAt' => Carbon::now(), 'note' => 'Sem diferença na conferência seguinte.']);
                $runs[] = $i->runId;
            }
        }
        $this->recount($runs);
    }

    /** @param list<?string> $runIds */
    private function recount(array $runIds): void
    {
        foreach (ReconciliationRun::admin()->whereIn('id', array_unique(array_filter($runIds)))->get() as $run) {
            $open = ReconciliationItem::admin()->where('runId', $run->id)->where('status', 'OPEN')->count();
            $run->update(['totals' => array_merge(is_array($run->totals) ? $run->totals : [], ['open' => $open])]);
        }
    }

    /**
     * No que a fatura da plataforma difere da cobrança; `$p` nulo: a cobrança não existe no provedor.
     *
     * @param  array<string, mixed>|null  $p
     * @return list<string>
     */
    private static function platformTypes(?PlatformInvoice $inv, ?array $p): array
    {
        $deleted = ! $p || ! empty($p['deleted']);
        if (! $inv) {
            return $deleted ? [] : ['MISSING_LOCAL'];
        }
        if ($deleted) {
            return in_array($inv->status, ['CANCELED', 'REFUNDED'], true) ? [] : ['MISSING_REMOTE'];
        }
        $target = B::mapRemoteStatus($p['status'] ?? null);
        if (! Js::truthy($target)) {
            return ['UNKNOWN_STATUS'];
        }
        $types = $target !== $inv->status ? ['STATUS_MISMATCH'] : [];
        if (B::cents(B::invoiceValue($p) ?? 0) !== B::cents($inv->value)) {
            $types[] = 'VALUE_MISMATCH';
        } elseif (($p['dueDate'] ?? null) !== B::isoOf($inv->dueDate)) {
            $types[] = 'DUE_DATE_MISMATCH';
        }

        return $types;
    }

    /** A situação do provedor vale sobre a local sem ninguém decidir: avanço, exclusão da cobrança em aberto e fim da contestação. */
    private static function advances(string $target, string $current): bool
    {
        return (B::PRECEDENCE[$target] ?? -1) > (B::PRECEDENCE[$current] ?? -1)
            || ($target === 'CANCELED' && B::isOpen($current))
            || (in_array($current, B::DISPUTED_STATUSES, true) && (B::isPaid($target) || in_array($target, B::DISPUTED_STATUSES, true)));
    }

    /**
     * Leva à fatura os dados atuais da cobrança, pelo mesmo caminho dos avisos do provedor.
     *
     * @param  array<string, mixed>|null  $p
     * @param  bool  $status  false: só valor e vencimento, sem a situação que não avança sozinha
     */
    private function applyPlatform(?PlatformInvoice $inv, ?array $p, bool $status = true): void
    {
        if (! $p || ! empty($p['deleted'])) {
            if ($inv) {
                $this->synthetic('PLATFORM', 'PAYMENT_DELETED', ['id' => $inv->asaasPaymentId, 'customer' => '', 'value' => (float) Js::number($inv->value), 'billingType' => $inv->billingType ?? 'UNDEFINED', 'status' => 'DELETED', 'dueDate' => B::isoOf($inv->dueDate), 'deleted' => true]);
            }

            return;
        }
        $this->synthetic('PLATFORM', $inv ? 'PAYMENT_UPDATED' : 'PAYMENT_CREATED', $p);
        $target = B::mapRemoteStatus($p['status'] ?? null);
        if ($status && Js::truthy($target) && $target !== 'PENDING') {
            $this->synthetic('PLATFORM', B::eventForStatus($target), $p);
        }
    }

    /** @return list<string> */
    private function platform(callable $add): array
    {
        $gw = $this->asaas()->platform();
        $today = B::todaySP();
        $from = B::addDaysIso($today, -60);
        $to = B::addDaysIso($today, 45);
        $remote = B::arrList($gw->listPayments(['dueFrom' => $from, 'dueTo' => $to]));
        $remoteIds = array_flip(array_column($remote, 'id'));
        $local = PlatformInvoice::admin()->whereNotNull('asaasPaymentId')->where('dueDate', '>=', B::dateOf($from))->where('dueDate', '<=', B::dateOf($to))->get();
        // A fatura de vencimento fora da janela daqui continua sendo a da cobrança que o provedor listou.
        $byId = PlatformInvoice::admin()->whereIn('asaasPaymentId', array_keys($remoteIds))->get()->keyBy('asaasPaymentId');
        $snap = static fn (PlatformInvoice $i) => ['status' => $i->status, 'value' => (string) $i->value, 'dueDate' => B::isoOf($i->dueDate)];
        $rsnap = static fn (array $p) => ['status' => $p['status'] ?? null, 'value' => B::fixed2($p['value'] ?? null), 'dueDate' => $p['dueDate'] ?? null, 'deleted' => ! empty($p['deleted']), 'subscription' => $p['subscription'] ?? null];
        $find = static fn (string $id) => PlatformInvoice::admin()->where('asaasPaymentId', $id)->first();
        $compare = function (string $id, ?PlatformInvoice $inv, ?array $p) use ($add, $snap, $rsnap, $find): void {
            $target = ! $p || ! empty($p['deleted']) ? 'CANCELED' : B::mapRemoteStatus($p['status'] ?? null);
            $types = self::platformTypes($inv, $p);
            $status = ! $inv || ($target && self::advances($target, $inv->status));
            // Fatura não paga segue o valor e o vencimento do provedor mesmo que a situação não avance: a prorrogada lá deixa de estar vencida aqui.
            $data = $inv && ! B::isPaid($inv->status) && array_intersect($types, ['VALUE_MISMATCH', 'DUE_DATE_MISMATCH']) !== [];
            $add(['types' => $types, 'tenantId' => $inv?->tenantId, 'asaasPaymentId' => $id, 'localRef' => $inv?->id, 'local' => $inv ? $snap($inv) : null, 'remote' => $p ? $rsnap($p) : null]
                + ($status || $data
                    ? ['fix' => fn () => $this->applyPlatform($inv, $p, $status), 'recheck' => static fn () => self::platformTypes($find($id), $p)] : []));
        };

        foreach ($remote as $p) {
            $inv = $byId[$p['id']] ?? null;
            if (! $inv && (! empty($p['deleted']) || ! self::ours($p))) {
                continue;
            }
            $compare($p['id'], $inv, $p);
        }
        foreach ($local as $inv) {
            if (! isset($remoteIds[$inv->asaasPaymentId]) && $inv->status !== 'CANCELED') {
                // Fora da janela do provedor ou removida lá.
                $compare($inv->asaasPaymentId, $inv, B::arr($gw->getPayment($inv->asaasPaymentId)));
            }
        }
        $subs = Subscription::admin()->whereNotNull('asaasSubscriptionId')->whereIn('status', ['ACTIVE', 'PAST_DUE', 'PENDING_PAYMENT'])->whereNull('cancelAt')->with('plan.prices')->get();
        foreach ($subs as $s) {
            $r = B::arr($gw->getSubscription($s->asaasSubscriptionId));
            [$value, $cycle] = self::recurrence($s);
            $add(['types' => self::recurrenceDiffers($s, $r) ? ['SUBSCRIPTION_MISMATCH'] : [], 'tenantId' => $s->tenantId, 'localRef' => $s->id,
                'local' => ['status' => $s->status, 'asaasSubscriptionId' => $s->asaasSubscriptionId, 'value' => B::fixed2($value), 'cycle' => $cycle],
                'remote' => $r ? ['status' => $r['status'] ?? null, 'deleted' => ! empty($r['deleted']), 'value' => B::fixed2($r['value'] ?? null), 'cycle' => $r['cycle'] ?? null] : null]);
        }

        return [];
    }

    /** Cobrança do Orvya; as demais da conta têm outra origem. @param array<string, mixed> $p */
    private static function ours(array $p): bool
    {
        $ref = (string) ($p['externalReference'] ?? '');

        return (Js::truthy($p['subscription'] ?? null) && Subscription::admin()->where('asaasSubscriptionId', $p['subscription'])->exists())
            || (str_starts_with($ref, 'sub:') && Subscription::admin()->where('id', substr($ref, 4))->exists())
            || (str_starts_with($ref, 'inv:') && PlatformInvoice::admin()->where('id', substr($ref, 4))->exists());
    }

    /** Valor e ciclo da recorrência no provedor: os da mudança agendada, que vão para lá ao agendar. @return array{0: float, 1: string} */
    private static function recurrence(Subscription $s): array
    {
        $value = $s->pendingChangeAt && $s->pendingPrice !== null ? (float) Js::number($s->pendingPrice) : B::subscriptionValue($s, $s->plan);

        return [$value, ($s->pendingChangeAt ? $s->pendingCycle : null) ?? $s->cycle];
    }

    /** Recorrência removida, parada com plano a cobrar, ou ativa com valor ou ciclo de outra contratação. @param array<string, mixed>|null $r */
    private static function recurrenceDiffers(Subscription $s, ?array $r): bool
    {
        if (! $r || ! empty($r['deleted'])) {
            return true;
        }
        if (($r['status'] ?? null) !== 'ACTIVE') {
            return ($r['status'] ?? null) !== 'INACTIVE' || ! self::nothingToCharge($s);
        }
        // Na cortesia e na contratação ainda não paga, o plano local pode não ser o que está no provedor.
        if ($s->isComplimentary || $s->status === 'PENDING_PAYMENT') {
            return false;
        }
        [$value, $cycle] = self::recurrence($s);

        return B::cents($r['value'] ?? 0) !== B::cents($value) || ($r['cycle'] ?? null) !== $cycle;
    }

    /** Sem valor a cobrar, agora ou a partir da mudança agendada, a recorrência fica parada de propósito e volta com o plano pago. */
    private static function nothingToCharge(Subscription $s): bool
    {
        return B::subscriptionValue($s, $s->plan) == 0 || ($s->pendingChangeAt && $s->pendingPrice !== null && B::cents($s->pendingPrice) === 0);
    }

    /**
     * O registro difere da cobrança só pela situação. Removida no provedor, basta que aqui também não esteja mais em aberto.
     *
     * @param  array<string, mixed>  $p
     */
    private static function chargeDiffers(?string $current, array $p): bool
    {
        return empty($p['deleted']) ? ($current ?? 'PENDING') !== ($p['status'] ?? null) : ! in_array($current, ['CANCELED', 'DELETED', 'REFUNDED'], true);
    }

    /** @param array<string, mixed> $p */
    private function applyTenant(FinancialAccount $a, array $p): void
    {
        $this->synthetic('TENANT', ! empty($p['deleted']) ? 'PAYMENT_DELETED' : B::eventForStatus($p['status'] ?? null), $p, $a->tenantId, $a->id, ChargeProviderRegistry::providerOf($a));
    }

    /**
     * A2: corrige apenas a situação das cobranças dos escritórios (doc 06 §A.7 item 6).
     *
     * @param  array<string, int>  $totals
     * @return list<string> contas que não puderam ser conferidas
     */
    private function tenants(array &$totals, callable $add): array
    {
        $since = B::addDaysIso(B::todaySP(), -self::CHARGE_DAYS);
        $failed = [];
        $accounts = FinancialAccount::admin()->where('chargeEnabled', true)
            ->whereIn('tenantId', static fn ($live) => $live->select('id')->from('Tenant')->whereNull('deletedAt')->whereNull('purgedAt'))->get();
        foreach ($accounts as $a) {
            try {
                $gw = $this->charges()->forAccount($a);
                $remote = B::arrList($gw->listPayments(['dueFrom' => $since]));
                foreach ($remote as $p) {
                    $totals['skipped'] += (int) (empty($p['deleted']) && str_starts_with((string) ($p['externalReference'] ?? ''), 'charge:'));
                    $this->compareCharge($a, $p, $add);
                }
                // O provedor pode não listar a cobrança removida: a que está em aberto aqui e não veio é consultada uma a uma.
                foreach (array_diff($this->openCharges($a, $since), array_column($remote, 'id')) as $id) {
                    $p = B::arr($gw->getPayment($id));
                    if ($p && ! empty($p['deleted'])) {
                        $this->compareCharge($a, $p, $add);
                    }
                }
                foreach (array_diff($this->dunningCharges($a), array_column($remote, 'id')) as $id) {
                    if ($p = B::arr($gw->getPayment($id))) {
                        $this->compareCharge($a, $p, $add);
                    }
                }
            } catch (Throwable $e) {
                Log::warning("Conferência da conta {$a->id}: ".$e->getMessage());
                $failed[] = "{$a->name} (".Tenant::admin()->where('id', $a->tenantId)->value('name').')';
            }
        }

        return $failed;
    }

    /** @return list<string> cobranças em aberto da conta, dos lançamentos e das faturas */
    private function openCharges(FinancialAccount $a, string $since): array
    {
        $open = static fn ($q) => $q->where('tenantId', $a->tenantId)->whereNotNull('chargeExternalId')->where('dueDate', '>=', B::dateOf($since))
            ->where(static fn ($w) => $w->whereNull('chargeStatus')->orWhereIn('chargeStatus', B::OPEN_STATUSES))->pluck('chargeExternalId')->all();

        return array_values(array_unique([
            ...$open(FinancialEntry::admin()->where('accountId', $a->id)->whereNull('deletedAt')),
            ...$open(Bill::admin()->whereIn('entryId', static fn ($e) => $e->select('id')->from('FinancialEntry')->where('accountId', $a->id))),
        ]));
    }

    /**
     * Cobranças em negativação, ou recuperadas por ela e ainda sem baixa: isso leva meses depois do vencimento, fora do
     * período da listagem.
     *
     * @return list<string>
     */
    private function dunningCharges(FinancialAccount $a): array
    {
        return FinancialEntry::admin()->where('tenantId', $a->tenantId)->where('accountId', $a->id)->whereIn('chargeStatus', ['DUNNING_REQUESTED', 'DUNNING_RECEIVED'])
            ->where('settled', false)->whereNull('deletedAt')->whereNotNull('chargeExternalId')->pluck('chargeExternalId')->all();
    }

    /** A cobrança recuperada por negativação que ainda não deu baixa: até 12/2026 só a situação era gravada. @param array<string, mixed> $p */
    private static function recoveredUnsettled(Bill|FinancialEntry|null $local, array $p): bool
    {
        return ($p['status'] ?? null) === 'DUNNING_RECEIVED' && empty($p['deleted'])
            && ($local instanceof Bill ? in_array($local->status, ['OPEN', 'OVERDUE'], true) : $local && ! $local->settled && ! $local->deletedAt);
    }

    /** @param array<string, mixed> $p */
    private function compareCharge(FinancialAccount $a, array $p, callable $add): void
    {
        $find = static function () use ($a, $p): Bill|FinancialEntry|null {
            $ref = (string) ($p['externalReference'] ?? '');

            return match (true) {
                str_starts_with($ref, 'entry:') => FinancialEntry::admin()->where('tenantId', $a->tenantId)->where('id', substr($ref, 6))->first(['id', 'accountId', 'chargeStatus', 'chargeExternalId', 'settled', 'deletedAt']),
                str_starts_with($ref, 'bill:') => Bill::admin()->where('tenantId', $a->tenantId)->where('id', substr($ref, 5))->first(['id', 'entryId', 'chargeStatus', 'chargeExternalId', 'status']),
                default => null,
            };
        };
        $local = $find();
        if (! $local) {
            return;
        }
        $owner = $local instanceof Bill ? FinancialEntry::admin()->where('id', $local->entryId)->value('accountId') : $local->accountId;
        if ($owner !== null && $owner !== $a->id) {
            return; // Credenciamento repetido da mesma conta do provedor: a conferência é a da conta do registro.
        }
        // Boleto cancelado e emitido de novo: as duas cobranças têm a mesma referência, e só a atual tem situação aqui.
        $current = $local->chargeExternalId === (string) $p['id'];
        if (! $current && B::isPaid($p['status'] ?? null) && ! WebhookEvent::admin()->where('tenantId', $a->tenantId)->where('paymentRef', (string) $p['id'])->whereIn('eventType', ['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'])->exists()) {
            $this->applyTenant($a, $p); // Pagaram o boleto antigo: não há baixa, mas o escritório é avisado.
        }
        $deleted = ! empty($p['deleted']);
        $types = static fn (Bill|FinancialEntry|null $row) => self::chargeDiffers($row?->chargeStatus, $p) || self::recoveredUnsettled($row, $p) ? ['STATUS_MISMATCH'] : [];
        $fixable = self::recoveredUnsettled($local, $p) || self::advances($deleted ? 'CANCELED' : (string) ($p['status'] ?? ''), $local->chargeStatus ?? 'PENDING')
            || (($p['status'] ?? null) === 'DUNNING_REQUESTED' && ! $deleted && B::isOpen($local->chargeStatus ?? 'PENDING'));
        $add([
            'types' => $current ? $types($local) : [],
            'tenantId' => $a->tenantId, 'asaasPaymentId' => (string) $p['id'], 'localRef' => $local->id, 'local' => ['status' => $local->chargeStatus],
            'remote' => ['status' => $p['status'] ?? null, 'value' => $p['value'] ?? null, 'dueDate' => $p['dueDate'] ?? null, 'deleted' => $deleted, 'accountId' => $a->id],
        ] + ($fixable ? [
            'fix' => fn () => $this->applyTenant($a, $p),
            'recheck' => static fn () => $types($find()),
        ] : []));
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
                $this->applyTenant($a, $p);
                $left = [];
                $this->compareCharge($a, $p, static function (array $now) use (&$left) {
                    $left = $now['types'];
                });
            } else {
                $find = static fn () => PlatformInvoice::admin()->where('asaasPaymentId', $it->asaasPaymentId)->first();
                $p = B::arr($this->asaas()->platform()->getPayment($it->asaasPaymentId));
                $this->applyPlatform($find(), $p);
                $left = self::platformTypes($find(), $p);
            }
            if (in_array($it->type, $left, true)) {
                throw Errors::conflict('STILL_DIVERGENT', 'Os dados do provedor não puderam ser aplicados, e a diferença continua. Confira a cobrança aqui e no provedor; se ela estiver certa como está, ignore a divergência e informe o motivo.');
            }
        }
        // As repetições do mesmo caso, gravadas por conferências antigas, têm o mesmo destino.
        $case = self::sameCase($it->only(['asaasPaymentId', 'localRef']))->where('type', $it->type)->where('status', 'OPEN')->get();
        foreach ($case as $same) {
            $same->update(['status' => $action === 'APPLY_REMOTE' ? 'APPLIED' : 'IGNORED', 'resolvedById' => Ctx::get()->userId ?? null, 'resolvedAt' => Carbon::now(), 'note' => $note]);
        }
        $it->refresh();
        $this->audit->log(['action' => 'billing.reconcile.resolve', 'entity' => 'ReconciliationItem', 'entityId' => $id, 'tenantId' => $it->tenantId, 'after' => ['action' => $action, 'note' => $note]]);
        $this->recount($case->pluck('runId')->all());

        return $it;
    }
}
