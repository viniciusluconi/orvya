<?php

namespace App\Modules\Financial;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Http;
use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Core\Services\FieldHistory;
use App\Core\Services\StorageService;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Core\Support\MatterAccess;
use App\Core\Support\Pagination;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\CostCenter;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Transfer;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Billing\BillingUtil;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Documents\Files;
use App\Modules\Tenants\PlanLimitsService;
use Closure;
use DateTimeInterface;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/** Lançamentos, baixas, anexos, transferências e o job de recorrência (entries.service.ts). */
class EntriesService
{
    public const ENTRY_INCLUDE = [
        'category:id,name,color,parentId',
        'account:id,name,chargeProvider,chargeEnabled',
        'costCenter:id,name',
        'counterpart:id,name',
        'matter:id,title,visibility,createdById,responsibleId,responsibleTeamId,teamId',
    ];

    /** Pagamento reconhecido pelo provedor, inclusive o contestado, que só volta a ficar em aberto com o estorno. */
    private const PAID_CHARGE = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DUNNING_RECEIVED', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL'];

    private const INACTIVE_CHARGE = ['CANCELED', 'DELETED', 'REFUNDED'];

    /** Meses à frente mantidos materializados. */
    private const RECURRING_HORIZON = 11;

    public function __construct(
        private FinancialSettingsService $settings,
        private BillsService $bills,
        private AuditService $audit,
        private StorageService $storage,
        private PlanLimitsService $limits,
    ) {}

    /** Identidade estável inclusive para anexos antigos, sem expor a chave do armazenamento. */
    public static function attachmentId(string $key): string
    {
        return hash('sha256', $key);
    }

    private static function activeCharge(FinancialEntry $e): bool
    {
        return Js::truthy($e->chargeExternalId) && ! in_array($e->chargeStatus ?? '', self::INACTIVE_CHARGE, true);
    }

    private static function paidCharge(FinancialEntry $e): bool
    {
        return Js::truthy($e->chargeExternalId) && in_array($e->chargeStatus, self::PAID_CHARGE, true);
    }

    /** A conta perdeu (ou trocou) o provedor que emitiu a cobrança: por aqui não dá mais para cancelá-la nem receber o pagamento dela. */
    private static function detachedCharge(FinancialEntry $e): bool
    {
        return self::activeCharge($e) && ! ($e->account?->chargeEnabled && ChargeProviderRegistry::providerOf($e->account) === ChargeProviderRegistry::providerOf($e));
    }

    /** A cobrança ativa trava o lançamento enquanto a conta ainda usa o provedor que a emitiu. */
    private static function chargeLocks(FinancialEntry $e): bool
    {
        return self::activeCharge($e) && ! self::detachedCharge($e);
    }

    private static function paidByProvider(): AppError
    {
        return Errors::conflict('ENTRY_HAS_PAID_CHARGE', 'Este lançamento foi baixado pelo pagamento da cobrança no provedor. Para desfazer a baixa ou mudar valor, vencimento, conta ou contato, estorne a cobrança no provedor: o lançamento volta a ficar em aberto.');
    }

    /** Situação exibida: settled | pending | overdue. */
    public static function entryStatus(FinancialEntry $e, ?string $today = null): string
    {
        if ($e->settled) {
            return 'settled';
        }

        return strcmp(BillingUtil::isoOf($e->dueDate), $today ?? BillingUtil::todayIsoSP()) < 0 ? 'overdue' : 'pending';
    }

    /** @return array<string, mixed> */
    public static function entryOut(FinancialEntry $e): array
    {
        $out = $e->toArray();
        unset($out['attachmentKeys']);
        $attachments = [];
        foreach ($e->attachmentKeys as $index => $key) {
            $attachments[] = ['id' => self::attachmentId($key), 'index' => $index, 'name' => BillingUtil::attachmentName($key)];
        }

        return array_merge($out, ['attachments' => $attachments, 'matter' => MatterAccess::visibleMatterLabel($e->matter), 'status' => self::entryStatus($e), 'isTransfer' => Js::truthy($e->transferId), 'chargeDetached' => self::detachedCharge($e) && ! self::paidCharge($e)]);
    }

    private static function monthsBetween(string $a, string $b): int
    {
        [$ya, $ma] = array_map('intval', explode('-', $a));
        [$yb, $mb] = array_map('intval', explode('-', $b));

        return ($yb - $ya) * 12 + ($mb - $ma);
    }

    // ------------------------------------------------------------------ consulta

    private function buildWhere(array $q): Closure
    {
        $today = BillingUtil::dateOf(BillingUtil::todayIsoSP());

        return static function ($w) use ($q, $today) {
            $w->whereNull('deletedAt');
            if (Js::truthy($q['from'] ?? null)) {
                $w->where('dueDate', '>=', BillingUtil::dateOf($q['from']));
            }
            if (Js::truthy($q['to'] ?? null)) {
                $w->where('dueDate', '<=', BillingUtil::dateOf($q['to']));
            }
            if (! empty($q['accountId'])) {
                $w->whereIn('accountId', $q['accountId']);
            }
            if (! empty($q['categoryId'])) {
                $w->where(static fn ($c) => $c->whereIn('categoryId', $q['categoryId'])->orWhereHas('category', static fn ($p) => $p->whereIn('parentId', $q['categoryId'])));
            }
            if (! empty($q['costCenterId'])) {
                $w->whereIn('costCenterId', $q['costCenterId']);
            }
            foreach (['direction', 'counterpartId', 'matterId'] as $field) {
                if (Js::truthy($q[$field] ?? null)) {
                    $w->where($field, $q[$field]);
                }
            }
            $status = $q['status'] ?? null;
            if ($status === 'settled') {
                $w->where('settled', true);
            }
            if ($status === 'pending') {
                $w->where('settled', false)->where('dueDate', '>=', $today);
            }
            if ($status === 'overdue') {
                $w->where('settled', false)->where('dueDate', '<', $today);
            }
            $term = Js::trim((string) ($q['q'] ?? ''));
            if ($term !== '') {
                $like = '%'.Db::likeEscape($term).'%';
                $w->where(static fn ($t) => $t->whereRaw(Db::textLike('description'), [$like])->orWhereRaw(Db::textLike('documentNumber'), [$like])->orWhereHas('counterpart', static fn ($c) => $c->whereRaw(Db::textLike('name'), [$like])));
            }
        };
    }

    /** Quantidade e valor por situação no período (card "Financeiro" da área de trabalho); sem transferências. */
    public function summary(array $q): array
    {
        $groups = [];
        foreach (['settled', 'pending', 'overdue'] as $status) {
            $row = FinancialEntry::query()->where($this->buildWhere(array_merge($q, ['status' => $status])))->whereNull('transferId')
                ->toBase()->selectRaw('count(*) as "n", sum("value") as "total"')->first();
            $groups[$status] = ['count' => (int) $row->n, 'value' => Money::fromCents(Money::toCents($row->total))];
        }

        return ['groups' => $groups];
    }

    public function list(array $q): array
    {
        $where = $this->buildWhere($q);
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        // Totais do período: transferências só contam quando filtrado por conta (não alteram o resultado do escritório).
        $totals = FinancialEntry::query()->where($where);
        if (empty($q['accountId'])) {
            $totals->whereNull('transferId');
        }
        $rows = FinancialEntry::query()->with(self::ENTRY_INCLUDE)->where($where)->orderBy('dueDate')->orderBy('createdAt')->orderBy('id')->offset($offset)->limit($q['limit'] + 1)->get();
        $total = FinancialEntry::query()->where($where)->count();
        $sums = $totals->groupBy('direction', 'settled')->get(['direction', 'settled', Database::raw('sum("value") as "total"'), Database::raw('count(*) as "n"')]);
        $t = ['in' => 0, 'out' => 0, 'inSettled' => 0, 'outSettled' => 0];
        $counts = ['settledCount' => 0, 'inPendingCount' => 0, 'outPendingCount' => 0];
        foreach ($sums as $s) {
            $v = Money::toCents($s->total);
            $n = (int) $s->n;
            if ($s->settled) {
                $counts['settledCount'] += $n;
            } elseif ($s->direction === 'IN') {
                $counts['inPendingCount'] += $n;
            } else {
                $counts['outPendingCount'] += $n;
            }
            if ($s->direction === 'IN') {
                $t['in'] += $v;
                if ($s->settled) {
                    $t['inSettled'] += $v;
                }
            } else {
                $t['out'] += $v;
                if ($s->settled) {
                    $t['outSettled'] += $v;
                }
            }
        }

        $bills = Bill::query()->whereIn('id', $rows->pluck('billId')->filter()->unique()->values()->all())->get(['id', 'number', 'status'])->keyBy('id');
        $items = $rows->map(static fn (FinancialEntry $e) => self::entryOut($e) + ['bill' => $bills->get($e->billId)?->toArray()])->all();

        return Pagination::toPage($items, $offset, $q['limit'], $total) + [
            'totals' => $counts + [
                'in' => Money::fromCents($t['in']),
                'out' => Money::fromCents($t['out']),
                'balance' => Money::fromCents($t['in'] - $t['out']),
                'inSettled' => Money::fromCents($t['inSettled']),
                'outSettled' => Money::fromCents($t['outSettled']),
                'settledBalance' => Money::fromCents($t['inSettled'] - $t['outSettled']),
                'inPending' => Money::fromCents($t['in'] - $t['inSettled']),
                'outPending' => Money::fromCents($t['out'] - $t['outSettled']),
            ],
        ];
    }

    private function find(string $id): FinancialEntry
    {
        $e = FinancialEntry::query()->with(self::ENTRY_INCLUDE)->where('id', $id)->whereNull('deletedAt')->first();
        if (! $e) {
            throw Errors::notFound('Lançamento não encontrado.');
        }

        return $e;
    }

    public function get(string $id): array
    {
        $e = $this->find($id);
        $transfer = Js::truthy($e->transferId) ? Transfer::query()->where('id', $e->transferId)->first() : null;
        $bill = Js::truthy($e->billId) ? Bill::query()->where('id', $e->billId)->first(['id', 'number', 'status']) : null;
        $recurrenceCount = Js::truthy($e->recurrenceGroupId) ? FinancialEntry::query()->where('recurrenceGroupId', $e->recurrenceGroupId)->whereNull('deletedAt')->count() : 0;

        return array_merge(self::entryOut($e), ['transfer' => $transfer?->toArray(), 'bill' => $bill?->toArray(), 'recurrenceCount' => $recurrenceCount]);
    }

    // ------------------------------------------------------------------ validações

    public function assertRefs(array $r): void
    {
        if (Js::truthy($r['categoryId'] ?? null)) {
            $c = FinancialCategory::query()->where('id', $r['categoryId'])->first();
            if (! $c || $c->defaultFor === FinancialSettingsService::TRANSFER_CATEGORY) {
                throw Errors::field('categoryId', 'Categoria não encontrada');
            }
            if (! $c->allowsEntries) {
                throw Errors::field('categoryId', 'Esta categoria não permite lançamentos');
            }
            if ($c->status !== 'ACTIVE') {
                throw Errors::field('categoryId', 'Categoria inativa');
            }
        }
        if (Js::truthy($r['accountId'] ?? null)) {
            $a = FinancialAccount::query()->where('id', $r['accountId'])->first(['isActive']);
            if (! $a) {
                throw Errors::field('accountId', 'Conta não encontrada');
            }
            if (! $a->isActive) {
                throw Errors::field('accountId', 'Conta inativa');
            }
        }
        if (Js::truthy($r['costCenterId'] ?? null)) {
            $c = CostCenter::query()->where('id', $r['costCenterId'])->first();
            if (! $c) {
                throw Errors::field('costCenterId', 'Centro de custo não encontrado');
            }
            if ($c->status !== 'ACTIVE') {
                throw Errors::field('costCenterId', 'Centro de custo inativo');
            }
        }
        if (Js::truthy($r['counterpartId'] ?? null) && ! Contact::query()->where('id', $r['counterpartId'])->whereNull('deletedAt')->first(['id'])) {
            throw Errors::field('counterpartId', 'Contato não encontrado');
        }
        if (Js::truthy($r['matterId'] ?? null) && ! Matter::query()->where('id', $r['matterId'])->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->first(['id'])) {
            throw Errors::field('matterId', 'Processo ou caso não encontrado');
        }
    }

    // ------------------------------------------------------------------ escrita

    public function create(array $input): array
    {
        $this->assertRefs($input);
        $tenantId = Ctx::tenantId();
        $userId = Ctx::userId();
        $groupId = $input['recurringMonthly'] ? (string) Str::uuid() : null;
        $n = $input['recurringMonthly'] ? 12 : 1;
        $ids = [];
        $data = [];
        for ($i = 0; $i < $n; $i++) {
            $id = (string) Str::uuid();
            $ids[] = $id;
            $settled = $i === 0 && $input['settled'];
            $data[] = [
                'id' => $id,
                'tenantId' => $tenantId,
                'direction' => $input['direction'],
                'kind' => $input['kind'],
                'settled' => $settled,
                'dueDate' => BillingUtil::dateOf(BillingUtil::addMonthsIso($input['dueDate'], $i)),
                'settledAt' => $settled ? BillingUtil::dateOf($input['settledAt'] ?? $input['dueDate']) : null,
                'counterpartId' => $input['counterpartId'],
                'description' => $input['description'],
                'value' => $input['value'],
                'documentNumber' => $input['documentNumber'],
                'categoryId' => $input['categoryId'],
                'costCenterId' => $input['costCenterId'],
                'accountId' => $input['accountId'],
                'matterId' => $input['matterId'],
                'recurringMonthly' => $input['recurringMonthly'],
                'recurrenceGroupId' => $groupId,
                'createdById' => $userId,
            ];
        }
        FinancialEntry::insertRows($data);
        $this->audit->log(['action' => 'financial.entry.create', 'entity' => 'FinancialEntry', 'entityId' => $ids[0], 'after' => $data[0] + ['occurrences' => $n]]);

        return array_merge($this->get($ids[0]), ['createdIds' => $ids]);
    }

    public function update(string $id, array $input): array
    {
        $e = $this->find($id);
        if (Js::truthy($e->transferId)) {
            throw Errors::rule('ENTRY_IS_TRANSFER', 'Lançamentos de transferência não podem ser editados. Exclua a transferência e crie outra.');
        }
        // A tela e os apps mandam o formulário inteiro: só o que difere do lançamento aberto é alteração.
        $changed = self::changedFields($e, $input);
        $has = static fn (string $k) => array_key_exists($k, $changed);
        $moves = array_intersect_key($changed, array_flip(['value', 'dueDate', 'accountId', 'counterpartId', 'settled']));
        if (self::chargeLocks($e) && self::paidCharge($e)) {
            // Paga e em aberto (baixa desfeita à mão no passado): só falta baixar de novo.
            if ($moves !== [] && $moves !== ['settled' => true]) {
                throw self::paidByProvider();
            }
        } elseif (self::chargeLocks($e) && $moves !== []) {
            throw Errors::conflict('ENTRY_HAS_CHARGE', 'Este lançamento possui uma cobrança ativa no provedor de cobrança. Cancele a cobrança antes de alterar valor, vencimento, conta, contato ou situação.');
        }
        if (Js::truthy($e->billId) && ($has('value') || $has('counterpartId'))) {
            throw Errors::rule('ENTRY_FROM_BILL', 'Valor e contato de lançamento gerado por fatura não podem ser alterados.');
        }
        if (Js::truthy($e->billId) && ($changed['settled'] ?? null) === false) {
            throw Errors::rule('ENTRY_FROM_BILL', 'Este lançamento foi pago pela fatura. Para voltar a deixá-lo em aberto, use "Desfazer baixa" ou "Desfazer pagamento" na fatura.');
        }
        $this->assertRefs($changed);
        if ($has('kind')) {
            $kinds = $e->direction === 'IN' ? ['STANDALONE', 'ADVANCE', 'HONORARY'] : ['STANDALONE', 'CLIENT_EXPENSE'];
            if (! in_array($changed['kind'], $kinds, true)) {
                throw Errors::field('kind', 'Tipo inválido');
            }
        }
        $common = array_diff_key($changed, array_flip(['dueDate', 'settled', 'settledAt']));

        $own = $common;
        if ($has('dueDate')) {
            $own['dueDate'] = BillingUtil::dateOf($changed['dueDate']);
        }
        $settledAt = $changed['settledAt'] ?? ($e->settledAt ? BillingUtil::isoOf($e->settledAt) : ($changed['dueDate'] ?? BillingUtil::isoOf($e->dueDate)));
        if ($has('settled') && ! Js::truthy($e->billId)) {
            $own['settled'] = $changed['settled'];
            $own['settledAt'] = $changed['settled'] ? BillingUtil::dateOf($settledAt) : null;
        } elseif ($has('settledAt') && $e->settled) {
            $own['settledAt'] = BillingUtil::dateOf($changed['settledAt']);
        }

        Db::tx(function () use ($id, $input, $e, $changed, $common, $own, $settledAt) {
            $tenantId = Ctx::tenantId();
            $series = Js::truthy($e->recurrenceGroupId);
            if ($series) {
                self::lockSeries($e->recurrenceGroupId);
            }
            if ($series && $input['scope'] === 'following') {
                $this->updateFollowing($e, $common, $changed['dueDate'] ?? null);
            } elseif ($series && ($common !== [] || isset($changed['dueDate']))) {
                $this->keepSeriesModel($e, $changed['dueDate'] ?? null);
            }
            if ($own !== []) {
                FinancialEntry::query()->where('id', $id)->where('tenantId', $tenantId)->update($own);
            }
            if (Js::truthy($e->billId)) {
                $this->updateBill($e, $changed, $settledAt);
            }
        });
        $this->auditUpdate($e, $input['scope'] ?? 'this');

        return $this->get($id);
    }

    /**
     * Campos do corpo que diferem do lançamento. Vazio só apaga o que é opcional (documento, centro de custo e processo).
     *
     * @return array<string, mixed>
     */
    private static function changedFields(FinancialEntry $e, array $input): array
    {
        $out = [];
        foreach (['kind', 'counterpartId', 'description', 'categoryId', 'accountId'] as $field) {
            if (Js::truthy($input[$field] ?? null) && $input[$field] !== $e->{$field}) {
                $out[$field] = $input[$field];
            }
        }
        foreach (['documentNumber', 'costCenterId', 'matterId'] as $field) {
            if (array_key_exists($field, $input) && $input[$field] !== $e->{$field}) {
                $out[$field] = $input[$field];
            }
        }
        if (Js::truthy($input['value'] ?? null) && Money::toCents($input['value']) !== Money::toCents($e->value)) {
            $out['value'] = $input['value'];
        }
        if (Js::truthy($input['dueDate'] ?? null) && $input['dueDate'] !== BillingUtil::isoOf($e->dueDate)) {
            $out['dueDate'] = $input['dueDate'];
        }
        if (isset($input['settled']) && $input['settled'] !== $e->settled) {
            $out['settled'] = $input['settled'];
        }
        if (Js::truthy($input['settledAt'] ?? null) && (! $e->settledAt || $input['settledAt'] !== BillingUtil::isoOf($e->settledAt))) {
            $out['settledAt'] = $input['settledAt'];
        }

        return $out;
    }

    /** Vencimento, baixa e data da baixa do lançamento de fatura valem também para a fatura. */
    private function updateBill(FinancialEntry $e, array $changed, string $settledAt): void
    {
        $bill = static fn () => Bill::query()->where('id', $e->billId);
        if (isset($changed['dueDate'])) {
            $bill()->where('status', '<>', 'CANCELED')->update(['dueDate' => BillingUtil::dateOf($changed['dueDate'])]);
            // Prorrogada, deixa de estar vencida; se a data nova já passou, a rotina das vencidas marca e avisa.
            if (strcmp($changed['dueDate'], BillingUtil::todayIsoSP()) >= 0) {
                $bill()->where('status', 'OVERDUE')->update(['status' => 'OPEN']);
            }
        }
        if (isset($changed['settled'])) {
            $this->bills->markPaid($e->billId, $settledAt, null, true);
        } elseif ($e->settled && isset($changed['settledAt'])) {
            $bill()->where('status', 'PAID')->update(['paidAt' => BillingUtil::dateOf($settledAt)]);
        }
    }

    /** Antes e depois de cada campo alterado, para o histórico do lançamento. */
    private function auditUpdate(FinancialEntry $e, string $scope, string $connection = 'admin'): void
    {
        $fresh = FinancialEntry::query()->findOrFail($e->id);
        [$old, $new] = FieldHistory::changes('FinancialEntry', FieldHistory::snapshot('FinancialEntry', $e), FieldHistory::snapshot('FinancialEntry', $fresh));
        // Baixa, data da baixa e tipo não têm histórico de campo (nem "Restaurar"), mas seguem na auditoria.
        foreach (['settled', 'settledAt', 'kind'] as $key) {
            $a = FieldHistory::normalize($e->{$key});
            $b = FieldHistory::normalize($fresh->{$key});
            if (! FieldHistory::same($a, $b, $key)) {
                $old[$key] = $a;
                $new[$key] = $b;
            }
        }
        $this->audit->log(['action' => 'financial.entry.update', 'entity' => 'FinancialEntry', 'entityId' => $e->id, 'before' => $old, 'after' => $new + ['scope' => $scope]], $connection);
    }

    public function remove(string $id, string $scope = 'this'): void
    {
        $e = $this->find($id);
        if (Js::truthy($e->transferId)) {
            $this->deleteTransfer($e->transferId);

            return;
        }
        if (Js::truthy($e->billId)) {
            throw Errors::rule('ENTRY_FROM_BILL', 'Este lançamento foi gerado por uma fatura. Cancele a fatura para excluí-lo.');
        }
        if (Js::truthy($e->chargeExternalId) && Js::truthy($e->chargeStatus) && in_array($e->chargeStatus, self::PAID_CHARGE, true)) {
            throw Errors::conflict('ENTRY_HAS_PAID_CHARGE', 'Lançamento com cobrança paga não pode ser excluído.');
        }
        if (self::chargeLocks($e)) {
            throw Errors::conflict('ENTRY_HAS_CHARGE', 'Cancele a cobrança antes de excluir o lançamento.');
        }
        $now = Carbon::now();
        Db::tx(function () use ($id, $e, $scope, $now) {
            $tenantId = Ctx::tenantId();
            $series = $scope === 'following' && Js::truthy($e->recurrenceGroupId);
            if ($series) {
                self::lockSeries($e->recurrenceGroupId);
            }
            $future = static fn () => FinancialEntry::query()->where('tenantId', $tenantId)->where('recurrenceGroupId', $e->recurrenceGroupId)->whereNull('deletedAt')->where('settled', false)->where('dueDate', '>', $e->dueDate);
            if ($series) {
                $charged = $future()->with('account')->whereNotNull('chargeExternalId')->get();
                if ($charged->contains(self::chargeLocks(...))) {
                    throw Errors::conflict('ENTRY_HAS_CHARGE', 'Há lançamentos futuros com cobrança ativa no provedor de cobrança. Cancele as cobranças antes de excluir a série.');
                }
            }
            FinancialEntry::query()->where('id', $id)->where('tenantId', $tenantId)->update(['deletedAt' => $now]);
            if ($series) {
                $future()->update(['deletedAt' => $now]);
                // Interrompe a série: o job de recorrência não gera novas ocorrências.
                FinancialEntry::query()->where('tenantId', $tenantId)->where('recurrenceGroupId', $e->recurrenceGroupId)->update(['recurringMonthly' => false]);
            }
        });
        $this->audit->log(['action' => 'financial.entry.delete', 'entity' => 'FinancialEntry', 'entityId' => $id, 'before' => $e->toArray(), 'reason' => $scope === 'following' ? 'scope=following' : null]);
    }

    public function settle(string $id, string $date, ?string $accountId = null): array
    {
        $e = $this->find($id);
        // Mesmas regras de update()/unsettle(): a perna da transferência mudaria de conta sem a Transfer,
        // e a baixa local deixaria a cobrança do provedor em aberto para o cliente pagar.
        if (Js::truthy($e->transferId)) {
            throw Errors::rule('ENTRY_IS_TRANSFER', 'Transferências são sempre realizadas. Exclua a transferência se necessário.');
        }
        $settled = function (FinancialEntry $e) use ($id, $date, $accountId): array {
            if ($e->settledAt && BillingUtil::isoOf($e->settledAt) === $date && (! Js::truthy($accountId) || $accountId === $e->accountId)) {
                return $this->get($id); // o mesmo pedido em dobro
            }
            throw Errors::conflict('ENTRY_ALREADY_SETTLED', 'Este lançamento já está baixado'.($e->settledAt ? ' em '.$e->settledAt->format('d/m/Y') : '').'. Para mudar a data ou a conta, edite o lançamento.');
        };
        if ($e->settled) {
            return $settled($e);
        }
        if (self::chargeLocks($e)) {
            if (! self::paidCharge($e)) {
                throw Errors::conflict('ENTRY_HAS_CHARGE', 'Este lançamento possui uma cobrança ativa no provedor de cobrança. Marque a cobrança como paga ou cancele-a antes de dar baixa.');
            }
            if (Js::truthy($accountId) && $accountId !== $e->accountId) {
                throw self::paidByProvider();
            }
        }
        if (Js::truthy($accountId) && $accountId !== $e->accountId) {
            $this->assertRefs(['accountId' => $accountId]);
        }
        if (Js::truthy($e->billId)) {
            $this->bills->markPaid($e->billId, $date, $accountId);

            return $this->get($id);
        }
        $updated = Db::tx(function () use ($id, $e, $date, $accountId) {
            if (Js::truthy($accountId) && $accountId !== $e->accountId && Js::truthy($e->recurrenceGroupId)) {
                self::lockSeries($e->recurrenceGroupId);
                $this->keepSeriesModel($e);
            }

            return FinancialEntry::query()->where('id', $id)->where('settled', false)->update(['settled' => true, 'settledAt' => BillingUtil::dateOf($date)] + (Js::truthy($accountId) ? ['accountId' => $accountId] : []));
        });
        if (! $updated) {
            return $settled($this->find($id));
        }
        $this->audit->log(['action' => 'financial.entry.settle', 'entity' => 'FinancialEntry', 'entityId' => $id, 'before' => ['settled' => $e->settled], 'after' => ['settled' => true, 'date' => $date, 'accountId' => $accountId]]);

        return $this->get($id);
    }

    public function unsettle(string $id): array
    {
        $e = $this->find($id);
        if (Js::truthy($e->transferId)) {
            throw Errors::rule('ENTRY_IS_TRANSFER', 'Transferências são sempre realizadas. Exclua a transferência se necessário.');
        }
        if ($e->settled && self::paidCharge($e) && self::chargeLocks($e)) {
            throw self::paidByProvider();
        }
        if (Js::truthy($e->billId)) {
            $this->bills->reopen($e->billId);

            return $this->get($id);
        }
        if (! FinancialEntry::query()->where('id', $id)->where('settled', true)->update(['settled' => false, 'settledAt' => null])) {
            return $this->get($id);
        }
        $this->audit->log(['action' => 'financial.entry.unsettle', 'entity' => 'FinancialEntry', 'entityId' => $id, 'before' => ['settled' => $e->settled, 'settledAt' => $e->settledAt]]);

        return $this->get($id);
    }

    /** @param list<UploadFile> $files */
    public function addAttachments(string $id, array $files): array
    {
        $this->find($id);
        if ($files === []) {
            throw Errors::field('files', 'Selecione ao menos um arquivo');
        }
        $total = array_sum(array_map(static fn (UploadFile $file) => $file->size, $files));
        $this->limits->reserveStorage($total);
        $keys = [];
        try {
            foreach ($files as $file) {
                $key = $this->storage->key(Ctx::tenantId(), 'financial-entries').'/'.rawurlencode(Files::safeName(Files::fixFileName($file->originalname)));
                $this->storage->put($key, $file->buffer, $file->mimetype !== '' ? $file->mimetype : 'application/octet-stream');
                $keys[] = $key;
            }
            Db::tx(function () use ($id, $keys, $files) {
                $updated = Db::app()->update(
                    'UPDATE "FinancialEntry" SET "attachmentKeys" = array_cat("attachmentKeys", ?::text[]) WHERE id = ? AND "tenantId" = ? AND "deletedAt" IS NULL',
                    [Db::arrayParam($keys), $id, Ctx::tenantId()],
                );
                if (! $updated) {
                    throw Errors::notFound('Lançamento não encontrado.');
                }
                $this->audit->log(['action' => 'financial.entry.attachments', 'entity' => 'FinancialEntry', 'entityId' => $id, 'after' => ['files' => array_map(static fn (UploadFile $file) => ['name' => Files::fixFileName($file->originalname), 'size' => $file->size], $files)]], 'pgsql');
            });
        } catch (Throwable $error) {
            foreach ($keys as $key) {
                try {
                    $this->storage->remove($key);
                } catch (Throwable) {
                    // Promise.allSettled do original: a limpeza não mascara o erro principal.
                }
            }
            try {
                $this->limits->addStorage(-$total);
            } catch (Throwable $cleanup) {
                Log::warning('Falha ao reverter uso de armazenamento: '.$cleanup->getMessage());
            }
            throw $error;
        }

        return $this->get($id);
    }

    /** Chave do anexo pela identidade ou, nos apps antigos, pela posição, que muda quando outra pessoa exclui um. */
    private static function attachmentKey(FinancialEntry $e, string|int|null $ref): ?string
    {
        foreach ($e->attachmentKeys as $index => $key) {
            if (Js::truthy($key) && (is_int($ref) ? $index === $ref : self::attachmentId($key) === $ref)) {
                return $key;
            }
        }

        return null;
    }

    /** Chave do anexo para abrir, baixar ou editar: a identidade lida antes de uma gravação do editor leva ao arquivo gravado. */
    private function currentAttachmentKey(string $id, string|int|null $ref): string
    {
        $key = self::attachmentKey($this->find($id), is_string($ref) ? BillingUtil::latestAttachmentId(Ctx::tenantId(), $ref) : $ref);
        if ($key === null) {
            throw Errors::notFound('Anexo não encontrado.');
        }

        return $key;
    }

    /**
     * Anexo que o editor de .docx (DocEditor) abre. Quem vê o financeiro pode editar, como no envio.
     *
     * @return array{key: string, name: string, canEdit: bool}
     */
    public function editorFile(string $id, string|int|null $ref): array
    {
        $key = $this->currentAttachmentKey($id, $ref);

        return ['key' => $key, 'name' => BillingUtil::attachmentName($key), 'canEdit' => true];
    }

    /**
     * Grava por cima do anexo `$key` o .docx salvo no editor: chave nova com o mesmo nome, trocada na lista só se a chave
     * antiga ainda está nela (sem sobrescrever envio ou exclusão concorrente), e a antiga apagada depois.
     */
    public function replaceAttachmentFromEditor(string $id, string $key, string $bytes): string
    {
        $this->find($id);
        $tenantId = Ctx::tenantId();
        $oldSize = (int) ($this->storage->size($key) ?? 0);
        $growth = strlen($bytes) - $oldSize;
        $this->limits->reserveStorage($growth);
        $newKey = $this->storage->key($tenantId, 'financial-entries').'/'.rawurlencode(Files::safeName(BillingUtil::attachmentName($key)));
        try {
            $this->storage->put($newKey, $bytes, Http::DOCX);
            Db::tx(function () use ($id, $key, $newKey, $tenantId, $oldSize, $bytes) {
                $updated = Db::app()->update(
                    'UPDATE "FinancialEntry" SET "attachmentKeys" = array_replace("attachmentKeys", ?, ?) WHERE id = ? AND "tenantId" = ? AND "deletedAt" IS NULL AND ? = ANY("attachmentKeys")',
                    [$key, $newKey, $id, $tenantId, $key],
                );
                if (! $updated) {
                    throw Errors::conflict('ATTACHMENTS_CHANGED', 'O anexo foi alterado ou excluído enquanto era editado.');
                }
                $this->audit->log(['action' => 'financial.entry.attachment.replace', 'entity' => 'FinancialEntry', 'entityId' => $id, 'before' => ['name' => BillingUtil::attachmentName($key), 'sizeBytes' => $oldSize], 'after' => ['name' => BillingUtil::attachmentName($newKey), 'sizeBytes' => strlen($bytes)]], 'pgsql');
            });
        } catch (Throwable $error) {
            try {
                $this->storage->remove($newKey);
            } catch (Throwable) {
            }
            if ($growth > 0) {
                $this->limits->addStorage(-$growth);
            }
            throw $error;
        }
        BillingUtil::rememberAttachmentReplaced($tenantId, self::attachmentId($key), self::attachmentId($newKey));
        if ($growth < 0) {
            $this->limits->addStorage($growth);
        }
        try {
            $this->storage->remove($key);
        } catch (Throwable $error) {
            Log::error('Não foi possível apagar o arquivo anterior de um anexo financeiro editado.', ['exception' => $error]);
        }

        return $newKey;
    }

    public function downloadAttachment(string $id, string|int $ref): Response
    {
        $key = $this->currentAttachmentKey($id, $ref);

        return Files::streamDownload($this->storage->get($key), BillingUtil::attachmentName($key));
    }

    public function removeAttachment(string $id, string $fileId): array
    {
        $entry = $this->find($id);
        $key = self::attachmentKey($entry, $fileId);
        if ($key === null) {
            throw Errors::notFound('Anexo não encontrado.');
        }
        $size = $this->storage->size($key);
        Db::tx(function () use ($id, $entry, $key, $fileId, $size) {
            // Não sobrescreve um envio/exclusão concorrente nem usa índices que podem ter mudado.
            $remaining = array_values(array_filter($entry->attachmentKeys, static fn ($item) => $item !== $key));
            $updated = Db::app()->update(
                'UPDATE "FinancialEntry" SET "attachmentKeys" = ?::text[] WHERE id = ? AND "tenantId" = ? AND "deletedAt" IS NULL AND "attachmentKeys" = ?::text[]',
                [Db::arrayParam($remaining), $id, Ctx::tenantId(), Db::arrayParam($entry->attachmentKeys)],
            );
            if (! $updated) {
                throw Errors::conflict('ATTACHMENTS_CHANGED', 'Os anexos foram alterados. Atualize a lista e tente novamente.');
            }
            $this->audit->log(['action' => 'financial.entry.attachment.remove', 'entity' => 'FinancialEntry', 'entityId' => $id, 'before' => ['id' => $fileId, 'name' => BillingUtil::attachmentName($key), 'sizeBytes' => $size]], 'pgsql');
        });
        $this->limits->addStorage(-($size ?? 0));
        try {
            $this->storage->remove($key);
        } catch (Throwable $error) {
            Log::error('Não foi possível apagar o arquivo de um anexo financeiro excluído.', ['exception' => $error]);
        }

        return $this->get($id);
    }

    // ------------------------------------------------------------------ transferências

    public function createTransfer(array $input): array
    {
        $accounts = FinancialAccount::query()->whereIn('id', [$input['fromAccountId'], $input['toAccountId']])->get(['id', 'isActive', 'name'])->keyBy('id');
        $from = $accounts->get($input['fromAccountId']);
        $to = $accounts->get($input['toAccountId']);
        if (! $from) {
            throw Errors::field('fromAccountId', 'Conta não encontrada');
        }
        if (! $to) {
            throw Errors::field('toAccountId', 'Conta não encontrada');
        }
        if (! $from->isActive) {
            throw Errors::field('fromAccountId', 'Conta inativa');
        }
        if (! $to->isActive) {
            throw Errors::field('toAccountId', 'Conta inativa');
        }
        if (! Membership::admin()->where('tenantId', Ctx::tenantId())->where('userId', $input['responsibleId'])->where('status', 'ACTIVE')->where('isCustomerPortal', false)->first()) {
            throw Errors::field('responsibleId', 'Responsável não encontrado');
        }
        $categoryId = $this->settings->categoryFor(FinancialSettingsService::TRANSFER_CATEGORY);
        $userId = Ctx::userId();
        $transfer = Db::tx(function () use ($input, $from, $to, $categoryId, $userId) {
            $tenantId = Ctx::tenantId();
            $date = BillingUtil::dateOf($input['date']);
            $t = Transfer::query()->create(['tenantId' => $tenantId, 'fromAccountId' => $from->id, 'toAccountId' => $to->id, 'date' => $date, 'value' => $input['value'], 'documentNumber' => $input['documentNumber'], 'description' => $input['description'], 'responsibleId' => $input['responsibleId']]);
            $base = ['tenantId' => $tenantId, 'kind' => 'TRANSFER', 'settled' => true, 'dueDate' => $date, 'settledAt' => $date, 'value' => $input['value'], 'documentNumber' => $input['documentNumber'], 'categoryId' => $categoryId, 'transferId' => $t->id, 'createdById' => $userId];
            FinancialEntry::insertRows([
                $base + ['direction' => 'OUT', 'accountId' => $from->id, 'description' => "{$input['description']} (para {$to->name})"],
                $base + ['direction' => 'IN', 'accountId' => $to->id, 'description' => "{$input['description']} (de {$from->name})"],
            ]);

            return $t;
        });
        $this->audit->log(['action' => 'financial.transfer.create', 'entity' => 'Transfer', 'entityId' => $transfer->id, 'after' => $transfer->toArray()]);

        return $this->getTransfer($transfer->id);
    }

    public function getTransfer(string $id): array
    {
        $t = Transfer::query()->where('id', $id)->first();
        if (! $t) {
            throw Errors::notFound('Transferência não encontrada.');
        }
        $entries = FinancialEntry::query()->with(self::ENTRY_INCLUDE)->where('transferId', $id)->whereNull('deletedAt')->get();

        return array_merge($t->toArray(), ['entries' => $entries->map(self::entryOut(...))->all()]);
    }

    public function deleteTransfer(string $id): void
    {
        $t = Transfer::query()->where('id', $id)->first();
        if (! $t) {
            throw Errors::notFound('Transferência não encontrada.');
        }
        Db::tx(function () use ($id) {
            $tenantId = Ctx::tenantId();
            FinancialEntry::query()->where('tenantId', $tenantId)->where('transferId', $id)->whereNull('deletedAt')->update(['deletedAt' => Carbon::now()]);
            Transfer::query()->where('id', $id)->where('tenantId', $tenantId)->delete();
        });
        $this->audit->log(['action' => 'financial.transfer.delete', 'entity' => 'Transfer', 'entityId' => $id, 'before' => $t->toArray()]);
    }

    // ------------------------------------------------------------------ job de recorrência

    /**
     * Mantém as séries "Repetir mensalmente" materializadas até RECURRING_HORIZON meses à frente.
     *
     * @return array{created: int, failed: int}
     */
    public function extendRecurring(?DateTimeInterface $now = null): array
    {
        $today = BillingUtil::todayIsoSP($now);
        $horizon = BillingUtil::addMonthsIso($today, self::RECURRING_HORIZON);
        $groups = FinancialEntry::admin()->where('recurringMonthly', true)->whereNull('deletedAt')->whereNotNull('recurrenceGroupId')
            ->groupBy('tenantId', 'recurrenceGroupId')->toBase()->get(['tenantId', 'recurrenceGroupId', Database::raw('max("dueDate") as "maxDue"')]);
        $created = 0;
        $failed = 0;
        foreach ($groups as $g) {
            if (! Js::truthy($g->recurrenceGroupId) || ! Js::truthy($g->maxDue) || strcmp(BillingUtil::isoOf((string) $g->maxDue), $horizon) >= 0) {
                continue;
            }
            // Um grupo com erro persistente não bloqueia os seguintes todos os dias (REL-06).
            try {
                $created += Ctx::runAsTenant($g->tenantId, fn () => $this->extendGroup($g->recurrenceGroupId, $horizon));
            } catch (Throwable $e) {
                $failed++;
                Log::error("financial.recurring: falha no grupo {$g->recurrenceGroupId}: {$e->getMessage()}");
            }
        }
        if ($created) {
            Log::info("financial.recurring: $created lançamento(s) gerado(s)");
        }

        return ['created' => $created, 'failed' => $failed];
    }

    private function extendGroup(string $groupId, string $horizon): int
    {
        return Db::tx(function () use ($groupId, $horizon) {
            self::lockSeries($groupId);

            return $this->appendOccurrences($groupId, $horizon);
        });
    }

    // ------------------------------------------------------------------ série mensal

    /** Edição, exclusão e geração da mesma série não correm juntas. */
    private static function lockSeries(string $groupId): void
    {
        Db::app()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["financial.recurring:$groupId"]);
    }

    /**
     * Ocorrências da série, da última gerada para trás. A ordem é a de geração, e não só a do vencimento, porque um
     * lançamento adiado sozinho pode passar da última. As excluídas entram: contam o mês delas como já gerado.
     *
     * @return Collection<int, FinancialEntry>
     */
    private static function seriesTail(string $groupId): Collection
    {
        return FinancialEntry::query()->where('recurrenceGroupId', $groupId)->orderBy('createdAt', 'desc')->orderBy('dueDate', 'desc')->limit(12)->get();
    }

    private static function lastDay(string $iso): int
    {
        return (int) substr(BillingUtil::addMonthsIso(substr($iso, 0, 8).'31', 0), 8, 2);
    }

    /**
     * Dia de vencimento da série (1 a 31): o que explica mais ocorrências, já que um mês curto esconde os dias 29 a 31.
     * Em empate vale o dia de `$ref`; com `$matchRef`, só os dias que dão a data de `$ref` no mês dela.
     *
     * @param  list<string>  $dates
     */
    private static function seriesDay(array $dates, string $ref, bool $matchRef): int
    {
        $refDay = (int) substr($ref, 8, 2);
        $fits = static fn (string $iso, int $day) => (int) substr($iso, 8, 2) === min($day, self::lastDay($iso));
        $count = static fn (int $day) => count(array_filter($dates, static fn (string $iso) => $fits($iso, $day)));
        $best = $refDay;
        $most = $count($refDay);
        for ($day = 1; $day <= 31; $day++) {
            if ((! $matchRef || $fits($ref, $day)) && $count($day) > $most) {
                [$best, $most] = [$day, $count($day)];
            }
        }

        return $best;
    }

    /**
     * Dia de vencimento (1 a 31) que a série segue em cada ocorrência, das mais antigas para as mais novas. O dia muda
     * quando alguém altera "Este e os próximos"; a data adiada ou antecipada sozinha fica com null. Escolhe a leitura
     * com menos exceções e trocas: a exceção pesa mais que uma troca e menos que ir e voltar.
     *
     * @param  list<string>  $dates
     * @return list<int|null>
     */
    private static function seriesDays(array $dates): array
    {
        $fits = static fn (string $iso, int $day) => (int) substr($iso, 8, 2) === min($day, self::lastDay($iso));
        $cost = array_fill(1, 31, 0);
        $previous = [];
        foreach ($dates as $i => $iso) {
            $cheapest = (int) array_search(min($cost), $cost, true);
            $next = [];
            foreach ($cost as $day => $stay) {
                $switch = $cost[$cheapest] + 2;
                $previous[$i][$day] = $stay <= $switch ? $day : $cheapest;
                $next[$day] = min($stay, $switch) + ($fits($iso, $day) ? 0 : 3);
            }
            $cost = $next;
        }
        $days = [];
        $day = (int) array_search(min($cost), $cost, true);
        for ($i = count($dates) - 1; $i >= 0; $i--) {
            $days[$i] = $day;
            $day = $previous[$i][$day];
        }
        ksort($days);
        // Um trecho de um mês só é data escolhida à mão, menos o último, que é o modelo dos próximos meses. O mês
        // vizinho conta quando também serve para o dia, como 28/02 depois de 31/01.
        $out = [];
        for ($start = 0; $start < count($dates); $start = $end) {
            for ($end = $start; $end < count($dates) && $days[$end] === $days[$start]; $end++) {
                $out[$end] = $fits($dates[$end], $days[$end]) ? $days[$end] : null;
            }
            $count = count(array_filter(array_slice($out, $start)));
            if ($end < count($dates) && $count === 1 && ! $fits($dates[$end], $days[$start]) && ! ($start > 0 && $fits($dates[$start - 1], $days[$start]))) {
                array_splice($out, $start, null, array_fill(0, $end - $start, null));
            }
        }

        return $out;
    }

    /** Leva a alteração às ocorrências seguintes em aberto. As excluídas acompanham, porque são o modelo dos próximos meses. */
    private function updateFollowing(FinancialEntry $e, array $common, ?string $dueDate): void
    {
        $following = FinancialEntry::query()->where('recurrenceGroupId', $e->recurrenceGroupId)->where('settled', false)
            ->where('dueDate', '>', $e->dueDate)->where('id', '<>', $e->id)->with('account')->orderBy('dueDate')->get();
        $from = BillingUtil::isoOf($e->dueDate);
        $days = [];
        if ($dueDate !== null) {
            $all = FinancialEntry::query()->where('recurrenceGroupId', $e->recurrenceGroupId)->orderBy('createdAt')->orderBy('dueDate')->get(['id', 'dueDate']);
            $days = array_combine($all->pluck('id')->all(), self::seriesDays($all->map(static fn (FinancialEntry $a) => BillingUtil::isoOf($a->dueDate))->all()));
        }
        foreach ($following as $f) {
            $data = $common;
            $current = BillingUtil::isoOf($f->dueDate);
            // A ocorrência adiada ou antecipada sozinha fica na data que a pessoa escolheu.
            if ($dueDate !== null && $days[$f->id] !== null) {
                $data['dueDate'] = BillingUtil::dateOf(BillingUtil::addMonthsIso($dueDate, self::monthsBetween($from, $current)));
            }
            if ($data === []) {
                continue;
            }
            // Mesmas travas do lançamento atual: a ocorrência futura com cobrança ativa ou gerada por fatura
            // não muda de valor, vencimento, conta ou contato por arrasto da série.
            $moves = (isset($data['value']) && Money::toCents($data['value']) !== Money::toCents($f->value))
                || (isset($data['dueDate']) && BillingUtil::isoOf($data['dueDate']) !== $current)
                || (isset($data['accountId']) && $data['accountId'] !== $f->accountId)
                || (isset($data['counterpartId']) && $data['counterpartId'] !== $f->counterpartId);
            if (! $f->deletedAt && $moves && (self::chargeLocks($f) || Js::truthy($f->billId))) {
                throw Errors::conflict('ENTRY_HAS_CHARGE', 'Há lançamentos futuros com cobrança ativa ou gerados por fatura. Cancele as cobranças ou altere somente este lançamento.');
            }
            FinancialEntry::query()->where('id', $f->id)->update($data);
            if (! $f->deletedAt) {
                $this->auditUpdate($f, 'following', 'pgsql');
            }
        }
    }

    /**
     * A última ocorrência gerada é o modelo dos próximos meses. Antes de mudar só ela (ou de adiar outra para depois
     * dela), gera a seguinte com os dados da série: a alteração de um mês não se repete nos que ainda vão nascer.
     */
    private function keepSeriesModel(FinancialEntry $e, ?string $dueDate = null): void
    {
        $last = self::seriesTail($e->recurrenceGroupId)->first();
        $passes = $dueDate !== null && $last && $e->createdAt->equalTo($last->createdAt) && strcmp($dueDate, BillingUtil::isoOf($last->dueDate)) >= 0;
        if ($last?->id === $e->id || $passes) {
            $this->appendOccurrences($e->recurrenceGroupId);
        }
    }

    /** Gera as ocorrências seguintes à última: até `$horizon` ou, sem ele, só a próxima. Série encerrada não gera. */
    private function appendOccurrences(string $groupId, ?string $horizon = null): int
    {
        $tail = self::seriesTail($groupId);
        $last = $tail->first();
        if (! $last || ! $last->recurringMonthly) {
            return 0;
        }
        $lastDue = BillingUtil::isoOf($last->dueDate);
        $day = self::seriesDay($tail->map(static fn (FinancialEntry $t) => BillingUtil::isoOf($t->dueDate))->all(), $lastDue, true);
        $anchor = sprintf('%s-%02d', substr($lastDue, 0, 7), $day);
        $data = [];
        $next = BillingUtil::addMonthsIso($anchor, 1);
        while ($horizon === null ? $data === [] : strcmp($next, $horizon) <= 0 && count($data) < 120) {
            $data[] = [
                'tenantId' => $last->tenantId,
                'direction' => $last->direction,
                'kind' => $last->kind,
                'settled' => false,
                'dueDate' => BillingUtil::dateOf($next),
                'counterpartId' => $last->counterpartId,
                'description' => $last->description,
                'value' => $last->value,
                'documentNumber' => $last->documentNumber,
                'categoryId' => $last->categoryId,
                'costCenterId' => $last->costCenterId,
                'accountId' => $last->accountId,
                'matterId' => $last->matterId,
                'recurringMonthly' => true,
                'recurrenceGroupId' => $groupId,
                'createdById' => $last->createdById,
            ];
            $next = BillingUtil::addMonthsIso($anchor, count($data) + 1);
        }
        if ($data !== []) {
            FinancialEntry::insertRows($data);
        }

        return count($data);
    }
}
