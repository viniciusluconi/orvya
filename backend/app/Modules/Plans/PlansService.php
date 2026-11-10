<?php

namespace App\Modules\Plans;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Shared\Money;
use App\Core\Shared\PlanPricing;
use App\Core\Support\Js;
use App\Models\GlobalSetting;
use App\Models\Plan;
use App\Models\PlanAddon;
use App\Models\PlanPrice;
use App\Models\Subscription;
use App\Modules\Subscription\BillingUtil;
use App\Modules\Subscription\SubscriptionService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use stdClass;
use Throwable;

/** Catálogo de planos e add-ons (doc 05 §4.5): alimenta "Escolha o seu plano" e o enforcement de limites. */
class PlansService
{
    private const GB = 1024 ** 3;

    public function __construct(
        private AuditService $audit,
        private JobsService $jobs,
        private SubscriptionService $subscriptions,
    ) {}

    private static function m2(mixed $v): ?string
    {
        return $v === null ? null : BillingUtil::fixed2($v);
    }

    /** @return array<string, mixed> */
    private function publicView(Plan $p): array
    {
        $prices = [];
        foreach (['MONTHLY', 'YEARLY'] as $cycle) {
            $x = $p->prices->firstWhere('cycle', $cycle);
            if ($x) {
                $prices[$cycle] = ['value' => self::m2($x->value), 'promoValue' => self::m2(PlanPricing::effectivePlanPromo($x)), 'promoEndsAt' => $x->promoEndsAt];
            }
        }

        return [
            'id' => $p->id,
            'code' => $p->code,
            'name' => $p->name,
            'description' => $p->description,
            'audience' => $p->audience,
            'highlightTag' => $p->highlightTag,
            'sortOrder' => $p->sortOrder,
            'trialDays' => $p->trialDays,
            'maxSignatureSends' => $p->maxSignatureSends,
            'maxUsers' => $p->maxUsers,
            'storageBytes' => (string) $p->storageBytes,
            'monitoredLawsuits' => $p->monitoredLawsuits,
            'publicationNames' => $p->publicationNames,
            'whatsappEnabled' => $p->whatsappEnabled,
            'features' => $p->features,
            'prices' => $prices === [] ? new stdClass : $prices,
            'addons' => $p->addons->map(static fn (PlanAddon $a) => ['type' => $a->type, 'included' => $a->included, 'maxQuantity' => $a->maxQuantity, 'unitPrice' => self::m2($a->unitPrice)])->values()->all(),
        ];
    }

    public function publicList(): array
    {
        $plans = Plan::admin()->with(['prices', 'addons'])->where('isActive', true)->where('isPublic', true)->orderBy('sortOrder')->orderBy('code')->get();
        $offer = CommercialOffer::commercialOffer();

        return $plans->map(fn (Plan $p) => array_merge($this->publicView($p), ['trialDays' => $offer['trialEnabled'] ? $offer['trialDays'] : 0, 'offer' => $offer]))->values()->all();
    }

    /** @return array<string, mixed> */
    private function adminView(Plan $p): array
    {
        $subscribers = Subscription::admin()->where('planId', $p->id)->where('status', '!=', 'CANCELED')->count();
        $ever = Subscription::admin()->where(static fn ($w) => $w->where('planId', $p->id)->orWhere('pendingPlanId', $p->id))->count();

        return array_merge($this->publicView($p), [
            'isPublic' => $p->isPublic,
            'isActive' => $p->isActive,
            'prices' => $p->prices->map(static fn (PlanPrice $x) => ['cycle' => $x->cycle, 'value' => self::m2($x->value), 'promoValue' => self::m2($x->promoValue), 'promoEndsAt' => $x->promoEndsAt])->values()->all(),
            'addons' => $p->addons->map(static fn (PlanAddon $a) => ['id' => $a->id, 'type' => $a->type, 'included' => $a->included, 'maxQuantity' => $a->maxQuantity, 'unitPrice' => self::m2($a->unitPrice)])->values()->all(),
            'subscribers' => $subscribers,
            'everSubscribed' => $ever > 0,
            'createdAt' => $p->createdAt,
            'updatedAt' => $p->updatedAt,
        ]);
    }

    /** @param array<string, string> $q */
    public function adminList(array $q): array
    {
        $query = Plan::admin()->with(['prices', 'addons']);
        $active = $q['active'] ?? null;
        $public = $q['public'] ?? null;
        if ($active === '1' || $active === 'true') {
            $query->where('isActive', true);
        }
        if ($active === '0' || $active === 'false') {
            $query->where('isActive', false);
        }
        if ($public === '1' || $public === 'true') {
            $query->where('isPublic', true);
        }
        if ($public === '0' || $public === 'false') {
            $query->where('isPublic', false);
        }
        $term = $q['q'] ?? null;
        if (Js::truthy($term)) {
            $query->where(static fn ($w) => $w->where('code', 'like', '%'.Db::likeEscape(mb_strtoupper($term, 'UTF-8')).'%')->orWhere('name', 'ilike', '%'.Db::likeEscape($term).'%'));
        }

        return $query->orderBy('sortOrder')->orderBy('code')->get()->map(fn (Plan $p) => $this->adminView($p))->values()->all();
    }

    private function find(string $id): Plan
    {
        $p = Plan::admin()->with(['prices', 'addons'])->find($id);
        if (! $p) {
            throw Errors::notFound('Plano não encontrado.', 'PLAN_NOT_FOUND');
        }

        return $p;
    }

    public function get(string $id): array
    {
        $latest = GlobalSetting::admin()->where('key', 'like', 'billing.reprice.%')->whereRaw('"value"->>\'planId\' = ?', [$id])->orderBy('updatedAt', 'desc')->first(['key']);

        return array_merge($this->adminView($this->find($id)), ['latestRepriceId' => $latest ? str_replace('billing.reprice.', '', $latest->key) : null]);
    }

    /** @param list<array<string, mixed>> $addons */
    private function validateAddons(array $addons): void
    {
        $types = [];
        foreach ($addons as $i => $a) {
            if (in_array($a['type'], $types, true)) {
                throw Errors::field("addons.$i.type", 'Tipo de add-on duplicado.');
            }
            if ($a['maxQuantity'] < $a['included']) {
                throw Errors::field("addons.$i.maxQuantity", 'O máximo deve ser maior ou igual ao incluído.');
            }
            $types[] = $a['type'];
        }
    }

    /** @param list<array<string, mixed>> $prices */
    private function validatePrices(array $prices): void
    {
        $cycles = [];
        foreach ($prices as $i => $p) {
            if (in_array($p['cycle'], $cycles, true)) {
                throw Errors::field("prices.$i.cycle", 'Ciclo duplicado.');
            }
            if (Js::number($p['value']) < 0) {
                throw Errors::field("prices.$i.value", 'Valor inválido.');
            }
            if (Js::truthy($p['promoValue'] ?? null) && Js::number($p['promoValue']) >= Js::number($p['value'])) {
                throw Errors::field("prices.$i.promoValue", 'O preço promocional deve ser menor que o preço.');
            }
            $cycles[] = $p['cycle'];
        }
    }

    /** @param array<string, mixed> $input @return array<string, mixed> */
    private function data(array $input): array
    {
        $d = [];
        foreach (['code', 'name', 'description', 'audience', 'highlightTag', 'isPublic', 'isActive', 'trialDays', 'maxSignatureSends', 'maxUsers', 'monitoredLawsuits', 'publicationNames', 'whatsappEnabled'] as $k) {
            if (array_key_exists($k, $input)) {
                $d[$k] = $input[$k];
            }
        }
        if (array_key_exists('storageGb', $input)) {
            $d['storageBytes'] = (string) (int) Money::round($input['storageGb'] * self::GB);
        }
        if (array_key_exists('features', $input)) {
            $d['features'] = Js::obj($input['features']);
        }

        return $d;
    }

    /** @param list<array<string, mixed>> $prices @return list<array<string, mixed>> */
    private static function priceRows(array $prices, array $extra = []): array
    {
        return array_map(static fn ($x) => $extra + [
            'cycle' => $x['cycle'], 'value' => $x['value'], 'promoValue' => $x['promoValue'] ?? null,
            'promoEndsAt' => Js::truthy($x['promoEndsAt'] ?? null) ? Carbon::parse($x['promoEndsAt'])->utc() : null,
        ], $prices);
    }

    /** @param list<array<string, mixed>> $addons @return list<array<string, mixed>> */
    private static function addonRows(array $addons, array $extra = []): array
    {
        return array_map(static fn ($a) => $extra + ['type' => $a['type'], 'included' => $a['included'], 'maxQuantity' => $a['maxQuantity'], 'unitPrice' => $a['unitPrice']], $addons);
    }

    /** @param array<string, mixed> $input */
    public function create(array $input): array
    {
        $input['code'] = $input['code'] ?? 'PL_'.strtoupper(substr(str_replace('-', '', (string) Str::uuid()), 0, 20));
        if (Plan::admin()->where('code', $input['code'])->exists()) {
            throw Errors::conflict('PLAN_CODE_TAKEN', 'Já existe um plano com este código.', ['fieldErrors' => [['path' => 'code', 'message' => 'Código já utilizado.']]]);
        }
        $this->validatePrices($input['prices']);
        $this->validateAddons($input['addons']);
        $max = Plan::admin()->max('sortOrder');
        $plan = Db::adminTx(function () use ($input, $max) {
            $p = Plan::admin()->create(array_merge($this->data($input), [
                'code' => $input['code'],
                'name' => $input['name'],
                'maxSignatureSends' => $input['maxSignatureSends'],
                'maxUsers' => $input['maxUsers'],
                'storageBytes' => (string) (int) Money::round($input['storageGb'] * self::GB),
                'monitoredLawsuits' => $input['monitoredLawsuits'],
                'publicationNames' => $input['publicationNames'],
                'features' => Js::obj($input['features']),
                'sortOrder' => ((int) ($max ?? 0)) + 1,
            ]));
            PlanPrice::insertRows(self::priceRows($input['prices'], ['planId' => $p->id]), 'admin');
            PlanAddon::insertRows(self::addonRows($input['addons'], ['planId' => $p->id]), 'admin');
            $this->audit->log(['action' => 'plan.create', 'entity' => 'Plan', 'entityId' => $p->id, 'tenantId' => null, 'after' => $input]);

            return $p;
        });

        return $this->get($plan->id);
    }

    /** Assinatura comparável dos preços: ciclo, valor, promoção e validade. @param iterable<mixed> $prices @return list<string> */
    private static function priceSignature(iterable $prices): array
    {
        $out = [];
        foreach ($prices as $x) {
            $promo = BillingUtil::g($x, 'promoValue');
            $ends = BillingUtil::g($x, 'promoEndsAt');
            $out[] = json_encode([
                BillingUtil::g($x, 'cycle'), (float) Js::number(BillingUtil::g($x, 'value')), $promo !== null ? (float) Js::number($promo) : null,
                Js::truthy($ends) ? Js::isoFromMs(($ends instanceof \DateTimeInterface ? Carbon::instance($ends) : Carbon::parse((string) $ends))->getTimestampMs()) : null,
            ]);
        }
        sort($out, SORT_STRING);

        return $out;
    }

    /** @param array<string, mixed> $input */
    public function update(string $id, array $input): array
    {
        $p = $this->find($id);
        $view = $this->adminView($p);
        if (Js::truthy($input['code'] ?? null) && $input['code'] !== $p->code) {
            if ($view['everSubscribed']) {
                throw Errors::conflict('PLAN_CODE_IMMUTABLE', 'O código do plano não pode ser alterado depois de ter assinantes.');
            }
            if (Plan::admin()->where('code', $input['code'])->exists()) {
                throw Errors::conflict('PLAN_CODE_TAKEN', 'Já existe um plano com este código.');
            }
        }
        $prices = $input['prices'] ?? null;
        $addons = $input['addons'] ?? null;
        if (is_array($prices)) {
            $this->validatePrices($prices);
        }
        if (is_array($addons)) {
            $this->validateAddons($addons);
        }
        $priceChanged = is_array($prices) && self::priceSignature($prices) !== self::priceSignature($view['prices']);
        if (is_array($prices)) {
            $kept = array_column($prices, 'cycle');
            $removed = $p->prices->pluck('cycle')->filter(static fn ($cycle) => ! in_array($cycle, $kept, true))->values()->all();
            if ($removed !== [] && Subscription::admin()->where(static fn ($w) => $w
                ->where(static fn ($a) => $a->where('planId', $id)->whereIn('cycle', $removed)->where('status', '!=', 'CANCELED'))
                ->orWhere(static fn ($b) => $b->where('pendingPlanId', $id)->whereIn('pendingCycle', $removed)))->count()) {
                throw Errors::conflict('PLAN_CYCLE_IN_USE', 'Não é possível remover um ciclo com assinaturas ou mudanças agendadas.');
            }
        }
        $runId = $priceChanged && ! empty($input['applyPriceToExisting']) ? (string) Str::uuid() : null;
        Db::adminTx(function () use ($p, $id, $input, $prices, $addons, $priceChanged, $runId, $view) {
            $this->protectReferences($p, $input);
            // Congela as assinaturas legadas antes de substituir as linhas do catálogo.
            if ($priceChanged) {
                foreach ($p->prices as $price) {
                    Subscription::admin()->where('planId', $id)->where('cycle', $price->cycle)->whereNull('contractedPrice')
                        ->update(['contractedPrice' => PlanPricing::effectivePlanPromo($price) ?? $price->value]);
                }
            }
            $savedPlan = Plan::admin()->findOrFail($id);
            // O Prisma renova `updatedAt` em toda atualização, mesmo sem outros campos: é a versão do catálogo do reajuste.
            $savedPlan->forceFill($this->data($input) + ['updatedAt' => Carbon::now()])->save();
            if (is_array($prices)) {
                PlanPrice::admin()->where('planId', $id)->delete();
                PlanPrice::insertRows(self::priceRows($prices, ['planId' => $id]), 'admin');
            }
            if (is_array($addons)) {
                PlanAddon::admin()->where('planId', $id)->delete();
                PlanAddon::insertRows(self::addonRows($addons, ['planId' => $id]), 'admin');
            }
            if ($runId) {
                $targets = Subscription::admin()->where('planId', $id)->where('status', '!=', 'CANCELED')->get(['tenantId', 'planVersion']);
                GlobalSetting::admin()->create(['key' => "billing.reprice.$runId", 'value' => [
                    'planId' => $id, 'runId' => $runId, 'catalogVersion' => Js::isoFromMs($savedPlan->updatedAt->getTimestampMs()), 'requestedAt' => Js::isoFromMs(Js::now()),
                    'versions' => Js::obj($targets->pluck('planVersion', 'tenantId')->all()), 'prices' => $prices, 'targets' => $targets->pluck('tenantId')->values()->all(),
                    'results' => new stdClass, 'status' => 'QUEUED',
                ]]);
            }
            $before = $view;
            unset($before['addons']);
            $this->audit->log(['action' => 'plan.update', 'entity' => 'Plan', 'entityId' => $id, 'tenantId' => null, 'before' => $before, 'after' => $input]);
        });
        $reprice = null;
        if ($runId) {
            try {
                $this->enqueueReprice($id, $runId);
                $reprice = ['id' => $runId, 'state' => 'queued'];
            } catch (Throwable) {
                $reprice = ['id' => $runId, 'state' => 'not_queued'];
            }
        }

        return array_merge($this->get($id), ['reprice' => $reprice]);
    }

    public function duplicate(string $id, ?string $code, string $name): array
    {
        $p = $this->find($id);
        $features = $p->features;
        $input = [
            'name' => $name,
            'description' => $p->description,
            'audience' => $p->audience,
            'highlightTag' => null,
            'isPublic' => false,
            'isActive' => $p->isActive,
            'trialDays' => $p->trialDays,
            'maxSignatureSends' => $p->maxSignatureSends,
            'maxUsers' => $p->maxUsers,
            'storageGb' => Js::number((string) $p->storageBytes) / self::GB,
            'monitoredLawsuits' => $p->monitoredLawsuits,
            'publicationNames' => $p->publicationNames,
            'whatsappEnabled' => $p->whatsappEnabled,
            'features' => is_array($features) ? $features : [],
            'prices' => $p->prices->map(static fn (PlanPrice $x) => [
                'cycle' => $x->cycle, 'value' => (string) $x->value, 'promoValue' => $x->promoValue !== null ? (string) $x->promoValue : null,
                'promoEndsAt' => $x->promoEndsAt ? Js::isoFromMs($x->promoEndsAt->getTimestampMs()) : null,
            ])->values()->all(),
            'addons' => $p->addons->map(static fn (PlanAddon $a) => ['type' => $a->type, 'included' => $a->included, 'maxQuantity' => $a->maxQuantity, 'unitPrice' => (string) $a->unitPrice])->values()->all(),
        ];
        if ($code !== null) {
            $input = ['code' => $code] + $input;
        }

        return $this->create($input);
    }

    /** @param list<string> $ids */
    public function reorder(array $ids): void
    {
        $found = Plan::admin()->whereIn('id', $ids)->count();
        if ($found !== count($ids)) {
            throw Errors::rule('INVALID_PLAN_IDS', 'Lista de planos inválida.');
        }
        Db::adminTx(function () use ($ids) {
            foreach (array_values($ids) as $i => $id) {
                Plan::admin()->findOrFail($id)->forceFill(['sortOrder' => $i, 'updatedAt' => Carbon::now()])->save();
            }
            $this->audit->log(['action' => 'plan.reorder', 'entity' => 'Plan', 'tenantId' => null, 'after' => ['ids' => $ids]]);
        });
    }

    public function archive(string $id): array
    {
        $p = $this->find($id);
        Db::adminTx(function () use ($p, $id) {
            $this->protectReferences($p, ['isActive' => false]);
            Plan::admin()->findOrFail($id)->update(['isActive' => false, 'isPublic' => false]);
            $this->audit->log(['action' => 'plan.archive', 'entity' => 'Plan', 'entityId' => $id, 'tenantId' => null, 'before' => ['isActive' => $p->isActive, 'isPublic' => $p->isPublic], 'after' => ['isActive' => false, 'isPublic' => false]]);
        });

        return $this->get($id);
    }

    public function remove(string $id): void
    {
        $p = $this->find($id);
        $used = Subscription::admin()->where(static fn ($w) => $w->where('planId', $id)->orWhere('pendingPlanId', $id))->count();
        if ($used) {
            throw Errors::conflict('PLAN_HAS_SUBSCRIPTIONS', 'Este plano possui assinaturas. Arquive-o em vez de excluir.');
        }
        Db::adminTx(function () use ($p, $id) {
            $this->protectReferences($p, ['isActive' => false]);
            Plan::admin()->where('id', $id)->delete();
            $this->audit->log(['action' => 'plan.delete', 'entity' => 'Plan', 'entityId' => $id, 'tenantId' => null, 'before' => ['code' => $p->code, 'name' => $p->name]]);
        });
    }

    /** Chamar dentro de `Db::adminTx`. @param array<string, mixed> $input */
    private function protectReferences(Plan $p, array $input): void
    {
        Db::admin()->statement("SELECT pg_advisory_xact_lock(hashtextextended('commercial-plan-references', 0))");
        $current = Plan::admin()->findOrFail($p->id);
        $newCode = $input['code'] ?? null;
        $codeChanges = Js::truthy($newCode) && $newCode !== $current->code;
        if ($codeChanges && Subscription::admin()->where(static fn ($w) => $w->where('planId', $p->id)->orWhere('pendingPlanId', $p->id))->count()) {
            throw Errors::conflict('PLAN_CODE_IMMUTABLE', 'O identificador de um plano com histórico de assinaturas não pode ser alterado.');
        }
        $signup = GlobalSetting::admin()->find('signup.trialPlanCode');
        $billing = GlobalSetting::admin()->find('billing.general');
        $signupCode = $signup?->value ?? 'VIP';
        $billingValue = $billing?->value;
        $fallbackCode = is_array($billingValue) ? ($billingValue['trialFallbackPlanCode'] ?? null) : null;
        if (($signupCode === $current->code || $fallbackCode === $current->code) && (($input['isActive'] ?? null) === false || $codeChanges)) {
            throw Errors::conflict('PLAN_REFERENCED', $signupCode === $current->code
                ? 'Este plano é usado na avaliação gratuita. Escolha outro plano em Configurações antes de arquivar, excluir ou alterar seu identificador.'
                : 'Este plano é usado após a avaliação. Altere essa política antes de arquivar, excluir ou alterar seu identificador.');
        }
        if ($fallbackCode === $current->code && is_array($input['prices'] ?? null)) {
            if (! BillingUtil::isPermanentlyFreePlan(['isActive' => true, 'prices' => $input['prices']])) {
                throw Errors::conflict('PLAN_REFERENCED', 'O plano usado após a avaliação precisa continuar gratuito. Altere essa política antes de modificar o preço.');
            }
        }
    }

    /** @param list<array<string, mixed>> $prices */
    public function previewReprice(string $planId, array $prices): array
    {
        $this->find($planId);
        $this->validatePrices($prices);
        $rows = Subscription::admin()->where('planId', $planId)->where('status', '!=', 'CANCELED')->get();
        $eligible = $rows->filter(static function (Subscription $s) use ($prices) {
            $price = null;
            foreach ($prices as $p) {
                if ($p['cycle'] === $s->cycle) {
                    $price = $p;
                    break;
                }
            }

            return in_array($s->status, ['ACTIVE', 'PAST_DUE'], true) && $s->customPrice === null && ! $s->isComplimentary && ! Js::truthy($s->pendingPlanId) && ! Js::truthy($s->pendingCycle)
                && ! $s->pendingChangeAt && ! $s->cancelAt && $price !== null
                && ((float) Js::number(PlanPricing::effectivePlanPromo($price) ?? $price['value']) == 0.0 || Js::truthy($s->asaasSubscriptionId));
        });

        return ['total' => $rows->count(), 'eligible' => $eligible->count(), 'exceptions' => $rows->count() - $eligible->count()];
    }

    /** Mapa JSON lido do banco: o objeto vazio chega como stdClass. @return array<string, mixed> */
    private static function map(mixed $value): array
    {
        return is_array($value) ? $value : [];
    }

    /** @return array<string, mixed> */
    private function repriceRun(string $planId, string $runId): array
    {
        $run = GlobalSetting::admin()->find("billing.reprice.$runId")?->value;
        if (! is_array($run) || ($run['planId'] ?? null) !== $planId) {
            throw Errors::notFound('Reajuste não encontrado.');
        }
        $run['results'] = self::map($run['results'] ?? null);
        $run['versions'] = self::map($run['versions'] ?? null);
        $run['targets'] = array_values(self::map($run['targets'] ?? null));

        return $run;
    }

    /** @param array<string, mixed> $run */
    private function persistRun(string $runId, array $run): void
    {
        $run['results'] = Js::obj($run['results']);
        $run['versions'] = Js::obj($run['versions']);
        GlobalSetting::admin()->findOrFail("billing.reprice.$runId")->update(['value' => $run]);
    }

    private function enqueueBatch(string $planId, string $runId): void
    {
        $this->jobs->enqueue('subscriptions.repriceBatch', ['planId' => $planId, 'runId' => $runId], ['jobId' => $runId]);
    }

    public function enqueueReprice(string $planId, string $runId): array
    {
        $run = $this->repriceRun($planId, $runId);
        if ($run['status'] === 'COMPLETED') {
            $failed = array_keys(array_filter($run['results'], static fn ($result) => ($result['status'] ?? null) === 'FAILED'));
            if ($failed === []) {
                return $this->repriceStatus($planId, $runId);
            }
            foreach ($failed as $tenantId) {
                unset($run['results'][$tenantId]);
            }
            $run['status'] = 'QUEUED';
            $this->persistRun($runId, $run);
            $completed = $this->jobs->find($runId);
            if ($completed && in_array($completed['state'] ?? null, ['completed', 'failed'], true)) {
                $this->jobs->forget($runId);
            }
        }
        $job = $this->jobs->find($runId);
        $state = $job['state'] ?? null;
        // Um job falho é repetido e um concluído é substituído: nos dois casos o registro antigo libera o jobId.
        if ($job && in_array($state, ['failed', 'completed'], true)) {
            $this->jobs->forget($runId);
            $this->enqueueBatch($planId, $runId);
        } elseif (! $job) {
            $this->enqueueBatch($planId, $runId);
        }

        return $this->repriceStatus($planId, $runId);
    }

    public function repriceStatus(string $planId, string $runId): array
    {
        $run = $this->repriceRun($planId, $runId);
        try {
            $queued = $this->jobs->status($runId);
        } catch (Throwable) {
            $queued = null;
        }
        $status = $run['status'] === 'COMPLETED' ? 'COMPLETED' : (($queued['state'] ?? null) === 'failed' ? 'INTERRUPTED' : (! $queued ? 'WAITING_QUEUE' : $run['status']));
        $results = array_values($run['results']);
        $by = static fn (string $s) => array_values(array_filter($results, static fn ($r) => ($r['status'] ?? null) === $s));

        return [
            'id' => $runId, 'status' => $status, 'queueState' => $queued['state'] ?? 'unavailable', 'requestedAt' => $run['requestedAt'] ?? null,
            'catalogVersion' => $run['catalogVersion'] ?? null, 'prices' => $run['prices'] ?? null, 'total' => count($run['targets']), 'processed' => count($results),
            'scheduled' => count($by('SCHEDULED')), 'skipped' => count($by('SKIPPED')), 'failed' => count($by('FAILED')), 'failures' => $by('FAILED'),
        ];
    }

    /** Snapshot durável: preços e população aprovados não dependem do catálogo no momento do worker. */
    public function repriceBatch(string $planId, ?string $runId = null): array
    {
        if (! $runId) {
            throw Errors::conflict('REPRICE_SNAPSHOT_REQUIRED', 'Reajuste antigo sem resumo congelado. Solicite novamente pelo catálogo.');
        }
        $run = $this->repriceRun($planId, $runId);
        $run['status'] = 'RUNNING';
        $this->persistRun($runId, $run);
        foreach ($run['targets'] as $tenantId) {
            if (! empty($run['results'][$tenantId])) {
                continue;
            }
            try {
                $version = $run['versions'][$tenantId] ?? null;
                $applied = $this->subscriptions->scheduleReprice($tenantId, $planId, $run['prices'], $runId, $version === null ? null : (int) $version);
                $run['results'][$tenantId] = ['tenantId' => $tenantId, 'status' => $applied ? 'SCHEDULED' : 'SKIPPED'];
            } catch (Throwable $e) {
                $run['results'][$tenantId] = ['tenantId' => $tenantId, 'status' => 'FAILED', 'error' => $e->getMessage()];
            }
            $this->persistRun($runId, $run);
        }
        $run['status'] = 'COMPLETED';
        $this->persistRun($runId, $run);
        $result = $this->repriceStatus($planId, $runId);
        $this->audit->log(['action' => 'plan.reprice.completed', 'entity' => 'Plan', 'entityId' => $planId, 'tenantId' => null, 'after' => $result]);

        return $result;
    }
}
