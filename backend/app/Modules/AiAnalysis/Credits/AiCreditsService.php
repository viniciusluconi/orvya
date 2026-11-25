<?php

namespace App\Modules\AiAnalysis\Credits;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\AiAnalysis;
use App\Models\AiCreditBucket;
use App\Models\AiCreditMovement;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\AiAnalysis\AiAnalysisSettings;
use App\Modules\Asaas\AsaasService;
use App\Modules\Subscription\BillingUtil as B;
use App\Modules\Subscription\SubscriptionService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Créditos da análise com IA (docs/modulos/creditos-ia.md), para os escritórios com a funcionalidade `aiCredits`.
 *
 * - O saldo é a soma dos lotes válidos (não vencidos nem estornados). O consumo usa primeiro o lote que vence antes.
 * - Os lotes nascem sob demanda, na primeira leitura do saldo ou no primeiro pedido: a avaliação grátis (uma vez), a
 *   franquia do mês do plano (do dia 1º ao último dia do mês, no fuso de Brasília, sem acumular) e os pacotes pagos
 *   (a fatura AI_CREDITS paga ganha o seu lote; estornada ou contestada, perde o que restava).
 * - O pedido debita o custo fixo da tarefa; a leitura e a revisão de documento debitam o adicional por página quando a
 *   entrada fica pronta, antes de chamar o modelo. Sem saldo, a análise não roda e nada é cobrado.
 * - A análise que falha devolve tudo o que debitou. A análise reaproveitada (mesmo item sem mudança) não cobra.
 * - Toda mudança acontece numa transação com a trava do escritório e deixa um lançamento no extrato com o saldo.
 */
final class AiCreditsService
{
    public const FEATURE = 'aiCredits';

    /** Tipo da fatura do pacote de créditos (PlatformInvoice.kind). */
    public const INVOICE_KIND = 'AI_CREDITS';

    public const TZ = 'America/Sao_Paulo';

    public const JOB_CANCEL = 'aiCredits.cancelInvoice';

    /** Pedidos de pacote em aberto por escritório. */
    public const MAX_OPEN_PURCHASES = 3;

    /** Fatura estornada ou contestada: o pacote perde os créditos que restavam. */
    public const REVOKED_STATUSES = ['REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'];

    public const SOURCE_LABEL = ['TRIAL' => 'Avaliação grátis', 'PLAN' => 'Franquia do plano', 'PURCHASE' => 'Pacote comprado', 'GRANT' => 'Concessão do Orvya'];

    public function __construct(private AiCreditsSettings $settings, private AuditService $audit) {}

    /** A cobrança por créditos vale para o escritório (funcionalidade `aiCredits`, global ou por escritório). */
    public static function active(?string $tenantId): bool
    {
        return $tenantId !== null && FeatureAccess::enabled(self::FEATURE, $tenantId);
    }

    /** Trava do saldo do escritório até o fim da transação. */
    private static function lock(string $tenantId): void
    {
        Db::app()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["ai-credits:$tenantId"]);
    }

    /**
     * Lotes que contam no saldo, na ordem de consumo.
     *
     * @return Builder<AiCreditBucket>
     */
    private static function validBuckets(): Builder
    {
        $now = Carbon::now();

        return AiCreditBucket::query()->where('remaining', '>', 0)->whereNull('revokedAt')
            ->where(static fn ($q) => $q->whereNull('expiresAt')->orWhere('expiresAt', '>', $now))
            ->orderByRaw('"expiresAt" ASC NULLS LAST')->orderBy('createdAt')->orderBy('id');
    }

    private static function sum(): int
    {
        return (int) self::validBuckets()->sum('remaining');
    }

    /** Saldo do escritório do contexto, com os lotes do mês e dos pacotes já criados. */
    public function balance(): int
    {
        $tenantId = Ctx::tenantId();

        return Db::tx(function () use ($tenantId) {
            self::lock($tenantId);
            $this->sync($tenantId);

            return self::sum();
        });
    }

    /**
     * Cria os lotes que faltam e baixa os que venceram ou foram estornados. Chamado dentro da transação com a trava.
     */
    private function sync(string $tenantId): void
    {
        $now = Carbon::now();
        $s = $this->settings->get();

        // Vencidos: o que restava sai do saldo, com o lançamento no extrato.
        $expired = AiCreditBucket::query()->where('remaining', '>', 0)->whereNull('revokedAt')->whereNotNull('expiresAt')->where('expiresAt', '<=', $now)->get();
        foreach ($expired as $b) {
            $this->move($tenantId, 'EXPIRE', -$b->remaining, self::sum(), $b, note: 'Créditos vencidos');
            $b->update(['remaining' => 0]);
        }

        // Pacotes: a fatura paga ganha o lote; estornada ou contestada, perde o que restava.
        $invoices = PlatformInvoice::admin()->where('tenantId', $tenantId)->where('kind', self::INVOICE_KIND)
            ->whereIn('status', [...B::PAID_STATUSES, ...self::REVOKED_STATUSES])->get();
        if ($invoices->isNotEmpty()) {
            $buckets = AiCreditBucket::query()->whereIn('invoiceId', $invoices->pluck('id')->all())->get()->keyBy('invoiceId');
            foreach ($invoices as $inv) {
                $bucket = $buckets->get($inv->id);
                if (B::isPaid($inv->status) && ! $bucket) {
                    $credits = (int) (is_array($inv->origin) ? ($inv->origin['aiCredits']['credits'] ?? 0) : 0);
                    if ($credits <= 0) {
                        Log::warning('Créditos de IA: fatura de pacote sem a quantidade de créditos', ['invoiceId' => $inv->id]);

                        continue;
                    }
                    $b = AiCreditBucket::query()->create([
                        'tenantId' => $tenantId, 'source' => 'PURCHASE', 'amount' => $credits, 'remaining' => $credits, 'periodKey' => $inv->id,
                        'invoiceId' => $inv->id, 'expiresAt' => Carbon::now()->addMonthsNoOverflow($s['packValidityMonths']), 'note' => $inv->description,
                    ]);
                    $this->move($tenantId, 'GRANT', $credits, self::sum(), $b, note: 'Pacote pago: '.($inv->description ?? $inv->id));
                } elseif (in_array($inv->status, self::REVOKED_STATUSES, true) && $bucket && ! $bucket->revokedAt) {
                    $left = $bucket->remaining;
                    $bucket->update(['remaining' => 0, 'revokedAt' => $now]);
                    $this->move($tenantId, 'REVOKE', -$left, self::sum(), $bucket, note: 'Pagamento do pacote estornado ou contestado');
                }
            }
        }

        // Avaliação grátis (uma vez) ou a franquia do mês do plano.
        $tenant = Tenant::admin()->where('id', $tenantId)->first(['id', 'status', 'trialEndsAt']);
        if (! $tenant) {
            return;
        }
        if ($tenant->status === 'TRIAL') {
            $credits = $s['trialCredits'];
            $ends = $tenant->trialEndsAt;
            if ($credits > 0 && $ends && $ends->gt($now) && ! AiCreditBucket::query()->where('source', 'TRIAL')->exists()) {
                $b = AiCreditBucket::query()->create(['tenantId' => $tenantId, 'source' => 'TRIAL', 'amount' => $credits, 'remaining' => $credits, 'periodKey' => 'trial', 'expiresAt' => $ends, 'note' => 'Avaliação grátis']);
                $this->move($tenantId, 'GRANT', $credits, self::sum(), $b, note: 'Créditos da avaliação grátis');
            }

            return;
        }
        $sub = Subscription::admin()->with('plan:id,code')->where('tenantId', $tenantId)->first(['id', 'tenantId', 'planId', 'status']);
        if (! in_array($tenant->status, ['ACTIVE', 'PAST_DUE'], true) || ! $sub || ! in_array($sub->status, ['ACTIVE', 'PAST_DUE'], true)) {
            return;
        }
        $month = Carbon::now(self::TZ);
        $key = $month->format('Y-m');
        $credits = $this->settings->monthlyFor($tenantId, $sub->plan?->code);
        if ($credits > 0 && ! AiCreditBucket::query()->where('source', 'PLAN')->where('periodKey', $key)->exists()) {
            $b = AiCreditBucket::query()->create([
                'tenantId' => $tenantId, 'source' => 'PLAN', 'amount' => $credits, 'remaining' => $credits, 'periodKey' => $key,
                'expiresAt' => $month->copy()->startOfMonth()->addMonthNoOverflow()->utc(), 'note' => 'Franquia de '.$month->format('m/Y'),
            ]);
            $this->move($tenantId, 'GRANT', $credits, self::sum(), $b, note: 'Franquia do plano de '.$month->format('m/Y'));
        }
    }

    private function move(string $tenantId, string $kind, int $amount, int $balanceAfter, ?AiCreditBucket $bucket = null, ?AiAnalysis $analysis = null, ?string $note = null): void
    {
        $userId = Ctx::get()->userId;
        AiCreditMovement::query()->create([
            'tenantId' => $tenantId, 'kind' => $kind, 'amount' => $amount, 'balanceAfter' => $balanceAfter,
            'bucketId' => $bucket?->id, 'source' => $bucket?->source, 'analysisId' => $analysis?->id, 'analysisKind' => $analysis?->kind,
            'userId' => $userId, 'note' => $note !== null ? mb_substr($note, 0, 300) : null,
        ]);
    }

    /** Erro de saldo insuficiente, com o que falta para a tela oferecer a compra. */
    public static function insufficient(int $needed, int $balance): AppError
    {
        $n = $needed === 1 ? '1 crédito' : "$needed créditos";
        $b = $balance === 1 ? '1 crédito' : "$balance créditos";

        return Errors::rule('AI_CREDITS', "Esta análise usa $n e o escritório tem $b. Um administrador pode comprar um pacote em Configurações › Escritório › Créditos de IA.", ['needed' => $needed, 'balance' => $balance]);
    }

    /**
     * Debita os créditos da análise (dentro de uma transação). Sem saldo, recusa com AI_CREDITS e nada muda.
     */
    public function charge(AiAnalysis $a, int $credits): void
    {
        if ($credits <= 0) {
            return;
        }
        $tenantId = $a->tenantId;
        self::lock($tenantId);
        $this->sync($tenantId);
        $balance = self::sum();
        if ($balance < $credits) {
            throw self::insufficient($credits, $balance);
        }
        $left = $credits;
        foreach (self::validBuckets()->lockForUpdate()->get() as $b) {
            if ($left <= 0) {
                break;
            }
            $take = min($left, $b->remaining);
            $b->update(['remaining' => $b->remaining - $take]);
            $left -= $take;
            $balance -= $take;
            $this->move($tenantId, 'DEBIT', -$take, $balance, $b, $a, AiAnalysisSettings::TASKS[$a->kind]['label'] ?? null);
        }
        $a->update(['creditsCharged' => $a->creditsCharged + $credits]);
    }

    /**
     * Adicional por página da leitura e da revisão de documento, com as páginas da entrada montada. Só cobra o que
     * ainda não foi cobrado, então a nova tentativa do job não cobra de novo.
     *
     * @param  array<string, mixed>  $meta
     */
    public function settle(AiAnalysis $a, array $meta): void
    {
        if ($a->creditsCharged <= 0 || ! in_array($a->kind, AiCreditsSettings::PAGE_KINDS, true) || ! is_numeric($meta['pages'] ?? null)) {
            return;
        }
        $pages = (int) $meta['pages'];
        $total = $this->settings->cost($a->kind, $pages);
        $extra = $total - $a->creditsCharged;
        if ($extra <= 0) {
            return;
        }
        try {
            Db::tx(fn () => $this->charge($a, $extra));
        } catch (AppError $e) {
            if ($e->errorCode !== 'AI_CREDITS') {
                throw $e;
            }
            $missing = $extra - (int) ($e->details['balance'] ?? 0);

            throw Errors::rule('AI_CREDITS', "O documento tem $pages ".($pages === 1 ? 'página' : 'páginas').": a análise usa $total créditos e faltam $missing. Os créditos já debitados voltaram ao saldo. Um administrador pode comprar um pacote em Configurações › Escritório › Créditos de IA.", ['needed' => $total, 'balance' => (int) ($e->details['balance'] ?? 0)]);
        }
    }

    /** Devolve tudo o que a análise debitou (análise que falhou). Repetir não devolve duas vezes. */
    public function refund(AiAnalysis $a): void
    {
        if ($a->creditsCharged <= 0) {
            return;
        }
        $tenantId = $a->tenantId;
        Db::tx(function () use ($a, $tenantId) {
            self::lock($tenantId);
            $fresh = AiAnalysis::query()->where('id', $a->id)->first(['id', 'kind', 'tenantId', 'creditsCharged']);
            if (! $fresh || $fresh->creditsCharged <= 0) {
                return;
            }
            $net = [];
            foreach (AiCreditMovement::query()->where('analysisId', $a->id)->whereIn('kind', ['DEBIT', 'REFUND'])->get(['bucketId', 'amount']) as $m) {
                if ($m->bucketId !== null) {
                    $net[$m->bucketId] = ($net[$m->bucketId] ?? 0) - $m->amount;
                }
            }
            $balance = self::sum();
            foreach ($net as $bucketId => $owed) {
                $b = AiCreditBucket::query()->where('id', $bucketId)->lockForUpdate()->first();
                if (! $b || $owed <= 0) {
                    continue;
                }
                $back = min($owed, $b->amount - $b->remaining);
                if ($back <= 0) {
                    continue;
                }
                $b->update(['remaining' => $b->remaining + $back]);
                $counts = ! $b->revokedAt && (! $b->expiresAt || $b->expiresAt->isFuture());
                $balance += $counts ? $back : 0;
                $this->move($tenantId, 'REFUND', $back, $balance, $b, $fresh, 'Análise não concluída: créditos devolvidos');
            }
            $fresh->update(['creditsCharged' => 0]);
        });
        $a->creditsCharged = 0;
    }

    /**
     * Situação para Configurações › Escritório › Créditos de IA: saldo, lotes, franquia, custos, pacotes, pedidos em
     * aberto e o extrato recente.
     *
     * @return array<string, mixed>
     */
    public function summary(): array
    {
        $tenantId = Ctx::tenantId();
        $balance = $this->balance();
        $s = $this->settings->get();
        $sub = Subscription::admin()->with('plan:id,code,name')->where('tenantId', $tenantId)->first(['id', 'planId', 'status']);
        $buckets = self::validBuckets()->get()->map(static fn (AiCreditBucket $b) => [
            'id' => $b->id, 'source' => $b->source, 'sourceLabel' => self::SOURCE_LABEL[$b->source] ?? $b->source,
            'amount' => $b->amount, 'remaining' => $b->remaining, 'expiresAt' => $b->expiresAt, 'note' => $b->note,
        ])->values()->all();
        $movements = AiCreditMovement::query()->orderByDesc('createdAt')->orderByDesc('id')->limit(200)->get();
        $names = User::admin()->whereIn('id', $movements->pluck('userId')->filter()->unique()->values()->all())->pluck('name', 'id');
        // Um lançamento por análise e tipo (o débito em dois lotes aparece somado).
        $rows = [];
        foreach ($movements as $m) {
            $key = $m->analysisId !== null ? $m->analysisId.':'.$m->kind : $m->id;
            if (isset($rows[$key])) {
                $rows[$key]['amount'] += $m->amount;

                continue;
            }
            $rows[$key] = [
                'id' => $m->id, 'kind' => $m->kind, 'amount' => $m->amount, 'balanceAfter' => $m->balanceAfter, 'source' => $m->source,
                'analysisKind' => $m->analysisKind, 'taskLabel' => $m->analysisKind ? (AiAnalysisSettings::TASKS[$m->analysisKind]['label'] ?? null) : null,
                'note' => $m->note, 'userName' => $m->userId ? ($names[$m->userId] ?? null) : null, 'createdAt' => $m->createdAt,
            ];
        }
        $canBuy = Permissions::can(Ctx::member(), 'plan.manage');
        $mode = app(AsaasService::class)->platformConfig()['mode'];
        $open = ! $canBuy ? collect() : PlatformInvoice::admin()->where('tenantId', $tenantId)->where('kind', self::INVOICE_KIND)->whereIn('status', B::OPEN_STATUSES)->orderByDesc('createdAt')->get();
        $month = Carbon::now(self::TZ);
        $monthly = $this->settings->monthlyFor($tenantId, $sub?->plan?->code);
        $used = (int) -AiCreditMovement::query()->where('kind', 'DEBIT')->where('createdAt', '>=', $month->copy()->startOfMonth()->utc())->sum('amount')
            - (int) AiCreditMovement::query()->where('kind', 'REFUND')->where('createdAt', '>=', $month->copy()->startOfMonth()->utc())->sum('amount');

        return [
            'active' => true,
            'balance' => $balance,
            'buckets' => $buckets,
            'monthly' => $monthly,
            'planName' => $sub?->plan?->name,
            'renewsAt' => $monthly > 0 ? $month->copy()->startOfMonth()->addMonthNoOverflow()->utc() : null,
            'usedThisMonth' => max(0, $used),
            'costs' => $this->costs(),
            'packs' => array_values(array_filter($s['packs'], static fn ($p) => $p['active'])),
            'packValidityMonths' => $s['packValidityMonths'],
            'openPurchases' => $open->map(static fn (PlatformInvoice $i) => SubscriptionService::invoiceView($i, $mode))->values()->all(),
            'movements' => array_slice(array_values($rows), 0, 60),
            'canBuy' => $canBuy,
        ];
    }

    /** @return list<array{kind: string, label: string, base: int, perStep: int, pageStep: int, includedPages: int}> */
    public function costs(): array
    {
        $costs = $this->settings->get()['costs'];
        $out = [];
        foreach (AiAnalysisSettings::TASKS as $kind => $def) {
            $out[] = ['kind' => $kind, 'label' => $def['label']] + $costs[$kind];
        }

        return $out;
    }

    /**
     * Pedido de um pacote: a fatura AI_CREDITS no Asaas (Pix, boleto ou cartão, pago pelas mesmas telas da fatura do
     * plano). Os créditos entram quando o pagamento é confirmado; sem pagamento até o vencimento, o pedido é cancelado.
     *
     * @return array<string, mixed> a fatura
     */
    public function purchase(string $packId): array
    {
        $tenantId = Ctx::tenantId();
        $pack = $this->settings->pack($packId);
        if (! $pack || ! $pack['active']) {
            throw Errors::field('packId', 'Escolha um dos pacotes disponíveis.');
        }
        if (Js::number($pack['price']) <= 0) {
            throw Errors::field('packId', 'Este pacote não tem preço. Fale com o suporte.');
        }
        $subs = app(SubscriptionService::class);

        return $subs->withLock($tenantId, function () use ($tenantId, $pack, $subs) {
            $open = PlatformInvoice::admin()->where('tenantId', $tenantId)->where('kind', self::INVOICE_KIND)->whereIn('status', B::OPEN_STATUSES)->count();
            if ($open >= self::MAX_OPEN_PURCHASES) {
                throw Errors::rule('AI_CREDITS_OPEN_PURCHASES', 'Há pedidos de créditos aguardando pagamento. Pague ou aguarde o vencimento de um deles antes de pedir outro.');
            }
            $sub = Subscription::admin()->where('tenantId', $tenantId)->first();
            if (! $sub) {
                throw Errors::notFound('Assinatura do escritório não encontrada.');
            }
            $asaas = app(AsaasService::class);
            $gw = $asaas->platform();
            $customerId = $sub->asaasCustomerId;
            // Cliente de outro ambiente (`sim_cus_…` com a chave real, ou o contrário) não existe nesta conta: cria outro.
            if (! Js::truthy($customerId) || ! AsaasService::sameEnvironment($gw, (string) $customerId)) {
                $t = Tenant::admin()->findOrFail($tenantId);
                $bc = is_array($sub->billingCustomer) ? $sub->billingCustomer : [];
                $doc = $bc['cpfCnpj'] ?? $t->document;
                if (! Js::truthy($doc)) {
                    throw Errors::rule('AI_CREDITS_BILLING_DATA', 'Informe o CPF ou CNPJ do escritório (Configurações › Escritório ou na página do plano) antes de comprar créditos.');
                }
                $customerId = B::arr($gw->createCustomer(['name' => $bc['name'] ?? $t->name, 'cpfCnpj' => $doc, 'email' => $bc['email'] ?? $t->email, 'externalReference' => $t->id, 'notificationDisabled' => true]))['id'];
                $sub->update(['asaasCustomerId' => $customerId]);
            }
            $s = $this->settings->get();
            $id = 'aic_'.bin2hex(random_bytes(10));
            $due = Carbon::now(self::TZ)->addDays($s['packDueDays'])->format('Y-m-d');
            $description = 'Orvya — '.number_format($pack['credits'], 0, ',', '.').' créditos de IA';
            Db::adminTx(function () use ($id, $sub, $pack, $due, $description) {
                PlatformInvoice::admin()->create([
                    'id' => $id, 'externalReference' => "inv:$id", 'subscriptionId' => $sub->id, 'tenantId' => $sub->tenantId, 'kind' => self::INVOICE_KIND,
                    'description' => $description, 'value' => $pack['price'], 'dueDate' => B::dateOf($due), 'status' => 'PENDING', 'billingType' => 'UNDEFINED',
                    'origin' => ['aiCredits' => ['packId' => $pack['id'], 'credits' => $pack['credits']]],
                    'failureReason' => 'Emissão em verificação. Aguarde a confirmação do provedor.',
                ]);
                $this->audit->log(['action' => 'aiCredits.purchase', 'entity' => 'PlatformInvoice', 'entityId' => $id, 'tenantId' => $sub->tenantId, 'after' => ['packId' => $pack['id'], 'credits' => $pack['credits'], 'value' => $pack['price']]]);
            });
            try {
                $payment = B::arr($gw->createPayment(['customer' => $customerId, 'billingType' => 'UNDEFINED', 'value' => (float) $pack['price'], 'dueDate' => $due, 'description' => $description, 'externalReference' => "inv:$id"]));
                $subs->upsertInvoiceFromPayment($sub, $payment ?? [], self::INVOICE_KIND, $description);
                PlatformInvoice::admin()->where('id', $id)->update(['failureReason' => null, 'updatedAt' => Carbon::now()]);
            } catch (Throwable $e) {
                $uncertain = B::uncertain($e) || ! ($e instanceof AppError) || $e->status >= 500;
                PlatformInvoice::admin()->where('id', $id)->update(($uncertain
                    ? ['failureReason' => 'Emissão em verificação. Aguarde alguns minutos e atualize a página.']
                    : ['status' => 'CANCELED', 'canceledAt' => Carbon::now(), 'failureReason' => 'O provedor recusou a cobrança. Confira os dados de cobrança e tente de novo.']) + ['updatedAt' => Carbon::now()]);
                if (! $uncertain) {
                    throw Errors::upstream('Não foi possível gerar a cobrança do pacote agora. Confira os dados de cobrança e tente de novo.');
                }
                try {
                    app(JobsService::class)->enqueue('billing.invoice.verify', ['id' => $id], ['jobId' => "invoice-verify-$id", 'attempts' => 8]);
                } catch (Throwable $err) {
                    Log::warning('Créditos de IA: verificação da emissão preservada para a conciliação: '.$err->getMessage());
                }
            }

            return SubscriptionService::invoiceView(PlatformInvoice::admin()->findOrFail($id), $asaas->platformConfig()['mode']);
        });
    }

    /**
     * Pedido de pacote vencido sem pagamento: a fatura já ficou cancelada aqui (BillingEventsService); este job apaga a
     * cobrança no Asaas, para ninguém pagar um pedido que não vale mais. Se o pagamento chegar mesmo assim, os créditos
     * entram normalmente.
     */
    public function cancelRemote(string $invoiceId): void
    {
        $inv = PlatformInvoice::admin()->find($invoiceId);
        if (! $inv || $inv->kind !== self::INVOICE_KIND || $inv->status !== 'CANCELED' || ! Js::truthy($inv->asaasPaymentId)) {
            return;
        }
        app(AsaasService::class)->platform($inv->asaasPaymentId)->deletePayment((string) $inv->asaasPaymentId);
    }

    /**
     * Super Admin: concede créditos a um escritório (cortesia, negociação, correção), com validade em meses.
     *
     * @return array{balance: int}
     */
    public function grant(string $tenantId, int $credits, int $months, string $note): array
    {
        if (! Tenant::admin()->where('id', $tenantId)->whereNull('deletedAt')->exists()) {
            throw Errors::notFound('Escritório não encontrado.');
        }
        $by = Ctx::get()->userId;
        $balance = Ctx::runAsTenant($tenantId, fn () => Db::tx(function () use ($tenantId, $credits, $months, $note, $by) {
            self::lock($tenantId);
            $this->sync($tenantId);
            $b = AiCreditBucket::query()->create([
                'tenantId' => $tenantId, 'source' => 'GRANT', 'amount' => $credits, 'remaining' => $credits,
                'expiresAt' => Carbon::now()->addMonthsNoOverflow($months), 'note' => mb_substr($note, 0, 300), 'createdById' => $by,
            ]);
            $this->move($tenantId, 'GRANT', $credits, self::sum(), $b, note: $note);

            return self::sum();
        }));
        $this->audit->log(['action' => 'aiCredits.grant', 'entity' => 'Tenant', 'entityId' => $tenantId, 'tenantId' => $tenantId, 'after' => ['credits' => $credits, 'months' => $months, 'note' => $note]]);

        return ['balance' => $balance];
    }

    /** Saldo de um escritório para o Super Admin (cria os lotes que faltam). */
    public function balanceOf(string $tenantId): int
    {
        return Ctx::runAsTenant($tenantId, fn () => $this->balance());
    }

    /**
     * Números do Super Admin nos últimos $days dias: créditos debitados e devolvidos por tarefa, o custo estimado por
     * crédito (para calibrar os custos) e os pacotes vendidos.
     *
     * @return array<string, mixed>
     */
    public function stats(int $days = 30): array
    {
        $since = Carbon::now()->subDays($days);
        $rows = AiAnalysis::admin()->where('createdAt', '>=', $since)->where('status', 'DONE')->where('creditsCharged', '>', 0)
            ->selectRaw('"kind", count(*) as n, sum("creditsCharged") as credits, sum("costUsd") as cost, max("costUsd") as max_cost, percentile_cont(0.9) within group (order by "costUsd") as p90')
            ->groupBy('kind')->get()->keyBy('kind');
        $tasks = [];
        foreach (AiAnalysisSettings::TASKS as $kind => $def) {
            $r = $rows->get($kind);
            $n = (int) ($r->n ?? 0);
            $credits = (int) ($r->credits ?? 0);
            $cost = (float) ($r->cost ?? 0);
            $tasks[] = [
                'kind' => $kind, 'label' => $def['label'], 'count' => $n, 'credits' => $credits, 'cost' => round($cost, 4),
                'costPerCredit' => $credits > 0 ? round($cost / $credits, 4) : null,
                'p90Cost' => $r && $r->p90 !== null ? round((float) $r->p90, 4) : null,
                'maxCost' => $r && $r->max_cost !== null ? round((float) $r->max_cost, 4) : null,
            ];
        }
        $paid = PlatformInvoice::admin()->where('kind', self::INVOICE_KIND)->whereIn('status', B::PAID_STATUSES)->where('paidAt', '>=', $since);
        $debited = (int) -AiCreditMovement::admin()->where('kind', 'DEBIT')->where('createdAt', '>=', $since)->sum('amount');
        $refunded = (int) AiCreditMovement::admin()->where('kind', 'REFUND')->where('createdAt', '>=', $since)->sum('amount');

        return [
            'days' => $days,
            'debited' => max(0, $debited - $refunded),
            'refunded' => $refunded,
            'tasks' => $tasks,
            'packsSold' => (clone $paid)->count(),
            'packsRevenue' => B::money2((clone $paid)->sum('value')),
        ];
    }
}
