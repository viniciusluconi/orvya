<?php

namespace App\Modules\Financial;

use App\Core\Context\Ctx;
use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Http;
use App\Core\Services\AuditService;
use App\Core\Services\EventsService;
use App\Core\Shared\Money;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\MatterAccess;
use App\Core\Support\Reports;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\Expense;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Models\Membership;
use App\Models\OfficeBillingSettings;
use App\Models\Tenant;
use App\Modules\Alerts\AlertsService;
use App\Modules\Alerts\PushService;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Billing\BillingUtil;
use App\Modules\Charges\ChargeProviderRegistry;
use Collator;
use DateTimeInterface;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/** Central de cobrança: itens a faturar, emissão, consulta, baixa, reabertura, cancelamento, PDF e o job de vencidas (bills.service.ts). */
class BillsService
{
    /** Vencidas há mais tempo já foram avisadas: a rotina só procura as que o provedor marcou nos últimos dias. */
    private const OVERDUE_NOTICE_DAYS = 7;

    private const CLIENT_DELETED = 'Este cliente está na Lixeira. Restaure o contato para gerar a fatura.';

    private const MATTER = 'matter:id,title,visibility,createdById,responsibleId,responsibleTeamId,teamId';

    private const MATTER_CNJ = 'matter:id,title,cnjNumber,visibility,createdById,responsibleId,responsibleTeamId,teamId';

    public function __construct(
        private FinancialSettingsService $settings,
        private AuditService $audit,
        private EventsService $events,
        private PushService $push,
        private TenantAsaasService $charges,
    ) {}

    private static function activeCharge(?string $status): bool
    {
        return ! in_array($status ?? '', ['CANCELED', 'DELETED', 'REFUNDED'], true);
    }

    /** O cliente ainda consegue pagar o boleto/PIX: a cobrança não foi cancelada, estornada nem recebida. */
    public static function chargeAwaitsPayment(?string $status): bool
    {
        return in_array($status ?? 'PENDING', ['PENDING', 'OVERDUE', 'AWAITING_RISK_ANALYSIS', 'DUNNING_REQUESTED'], true);
    }

    /** @return array{rules: list<array<string, mixed>>, simplesNacional: bool} */
    private function taxConfig(?string $clientId = null): array
    {
        $s = OfficeBillingSettings::query()->first();
        $client = Js::truthy($clientId) ? Contact::query()->where('id', $clientId)->first(['simplesNacional']) : null;
        $taxes = $s?->taxes;
        $rules = is_array($taxes) && array_is_list($taxes) && $taxes !== [] ? $taxes : ($s ? [] : Money::DEFAULT_TAX_RULES);

        return ['rules' => $rules, 'simplesNacional' => (bool) $s?->simplesNacional || (bool) $client?->simplesNacional];
    }

    /** @return array<string, mixed> */
    private static function withMatterLabel(Honorary|Expense $row): array
    {
        return array_merge($row->toArray(), ['matter' => MatterAccess::visibleMatterLabel($row->matter)]);
    }

    // ------------------------------------------------------------------ Central de cobrança: a faturar

    public function toBill(?string $q = null): array
    {
        $hons = Honorary::query()->whereNull('deletedAt')->where('status', 'TO_BILL')->whereNull('billId')->whereNotNull('value')
            ->groupBy('clientId')->get(['clientId', Database::raw('sum("value") as "total"'), Database::raw('count(*) as "n"')]);
        $exps = Expense::query()->whereNull('deletedAt')->where('kind', 'CLIENT_EXPENSE')->where('status', 'TO_REIMBURSE')->whereNull('billId')
            ->groupBy('clientId')->get(['clientId', Database::raw('sum("value") as "total"'), Database::raw('count(*) as "n"')]);
        $map = [];
        foreach ([['honoraries', $hons], ['expenses', $exps]] as [$field, $groups]) {
            foreach ($groups as $g) {
                $map[$g->clientId] ??= ['clientId' => $g->clientId, 'honoraries' => 0, 'expenses' => 0, 'count' => 0];
                $map[$g->clientId][$field] = Money::toCents($g->total);
                $map[$g->clientId]['count'] += (int) $g->n;
            }
        }
        $ids = array_map('strval', array_keys($map));
        $clients = $ids !== [] ? Contact::query()->whereIn('id', $ids)->get(['id', 'name', 'deletedAt'])->keyBy('id') : collect();
        $term = $q !== null ? mb_strtolower(Js::trim($q), 'UTF-8') : '';
        $items = [];
        foreach ($map as $r) {
            $client = $clients->get($r['clientId']);
            $name = $client->name ?? '—';
            if ($term !== '' && ! str_contains(mb_strtolower($name, 'UTF-8'), $term)) {
                continue;
            }
            $items[] = [
                'clientId' => (string) $r['clientId'],
                'clientName' => $name,
                // Na Lixeira, o valor continua a receber, mas só se fatura depois de restaurar o contato.
                'clientDeleted' => (bool) $client?->deletedAt,
                'expenses' => Money::fromCents($r['expenses']),
                'honoraries' => Money::fromCents($r['honoraries']),
                'total' => Money::fromCents($r['expenses'] + $r['honoraries']),
                'itemsCount' => $r['count'],
            ];
        }
        $collator = new Collator('pt_BR');
        usort($items, static fn (array $a, array $b) => $collator->compare($a['clientName'], $b['clientName']));
        $expenses = array_sum(array_map(static fn (array $r) => Money::toCents($r['expenses']), $items));
        $honoraries = array_sum(array_map(static fn (array $r) => Money::toCents($r['honoraries']), $items));

        return ['items' => $items, 'totals' => ['expenses' => Money::fromCents($expenses), 'honoraries' => Money::fromCents($honoraries), 'total' => Money::fromCents($expenses + $honoraries)]];
    }

    public function toBillClient(string $clientId): array
    {
        $client = Contact::query()->where('id', $clientId)->first(['id', 'name', 'kind', 'simplesNacional', 'documents', 'deletedAt']);
        if (! $client) {
            throw Errors::notFound('Cliente não encontrado.');
        }
        if ($client->deletedAt) {
            throw Errors::notFound(self::CLIENT_DELETED);
        }
        $honoraries = Honorary::query()->with(self::MATTER)->where('clientId', $clientId)->whereNull('deletedAt')->where('status', 'TO_BILL')->whereNull('billId')->whereNotNull('value')->orderBy('dueDate')->get();
        $expenses = Expense::query()->with(self::MATTER)->where('clientId', $clientId)->whereNull('deletedAt')->where('kind', 'CLIENT_EXPENSE')->where('status', 'TO_REIMBURSE')->whereNull('billId')->orderBy('date')->get();
        $tax = $this->taxConfig($clientId);

        return [
            'client' => ['id' => $client->id, 'name' => $client->name, 'kind' => $client->kind, 'simplesNacional' => $client->simplesNacional],
            'honoraries' => $honoraries->map(self::withMatterLabel(...))->all(),
            'expenses' => $expenses->map(self::withMatterLabel(...))->all(),
            'taxRules' => $tax['rules'],
            'simplesNacional' => $tax['simplesNacional'],
        ];
    }

    /** Prévia das retenções para uma seleção (mesma regra da emissão). */
    public function preview(array $input): array
    {
        $h = Honorary::query()->whereIn('id', $input['honoraryIds'])->where('clientId', $input['clientId'])->whereNull('deletedAt')->get(['value']);
        $e = Expense::query()->whereIn('id', $input['expenseIds'])->where('clientId', $input['clientId'])->whereNull('deletedAt')->get(['value']);

        return $this->computeTotals(self::sumCents($h), self::sumCents($e), $this->taxConfig($input['clientId']));
    }

    /** @param iterable<object> $rows */
    private static function sumCents(iterable $rows): int
    {
        $total = 0;
        foreach ($rows as $row) {
            $total += Money::toCents($row->value);
        }

        return $total;
    }

    /** @param array{rules: list<array<string, mixed>>, simplesNacional: bool} $tax */
    private function computeTotals(int $honCents, int $expCents, array $tax): array
    {
        $taxable = $honCents;
        $r = Money::computeRetentions($taxable, $tax['rules'], $tax['simplesNacional']);
        $gross = $taxable + $expCents;

        return [
            'honoraries' => Money::fromCents($honCents),
            'expenses' => Money::fromCents($expCents),
            'gross' => Money::fromCents($gross),
            'net' => Money::fromCents($gross - $r['totalRetainedCents']),
            'taxes' => ['taxableBase' => Money::fromCents($taxable), 'expensesTotal' => Money::fromCents($expCents), 'totalRetained' => Money::fromCents($r['totalRetainedCents']), 'simplesNacional' => $tax['simplesNacional'], 'items' => $r['taxes']],
            'retainedCents' => $r['totalRetainedCents'],
            'taxableCents' => $taxable,
        ];
    }

    // ------------------------------------------------------------------ emissão

    public function create(array $input): array
    {
        $client = Contact::query()->where('id', $input['clientId'])->first(['id', 'name', 'deletedAt']);
        if (! $client) {
            throw Errors::field('clientId', 'Cliente não encontrado');
        }
        if ($client->deletedAt) {
            throw Errors::field('clientId', self::CLIENT_DELETED);
        }
        $tax = $this->taxConfig($client->id);
        $categoryId = $this->settings->categoryFor('HONORARY');
        $accountId = $this->settings->defaultAccount();
        $userId = Ctx::userId();
        $unavailable = static fn () => Errors::conflict('BILL_ITEMS_UNAVAILABLE', 'Alguns itens selecionados já foram faturados ou não pertencem a este cliente. Atualize a página e tente novamente.');
        $hIds = array_values(array_unique($input['honoraryIds']));
        $eIds = array_values(array_unique($input['expenseIds']));
        try {
            $billId = Db::tx(function () use ($input, $client, $tax, $categoryId, $accountId, $userId, $unavailable, $hIds, $eIds) {
                $tenantId = Ctx::tenantId();
                // Trava os itens antes de ler valores: edição ou exclusão concorrente espera o commit e então
                // encontra o item faturado; sem a trava, o total sairia do valor anterior à edição.
                if ($hIds !== []) {
                    Db::app()->select('SELECT id FROM "Honorary" WHERE "tenantId" = ? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE', [$tenantId, Db::arrayParam($hIds)]);
                }
                if ($eIds !== []) {
                    Db::app()->select('SELECT id FROM "Expense" WHERE "tenantId" = ? AND id = ANY(?::text[]) ORDER BY id FOR UPDATE', [$tenantId, Db::arrayParam($eIds)]);
                }
                $hons = $hIds !== [] ? Honorary::query()->where('tenantId', $tenantId)->whereIn('id', $hIds)->where('clientId', $client->id)->whereNull('deletedAt')->where('status', 'TO_BILL')->whereNull('billId')->whereNotNull('value')->get(['id', 'value']) : collect();
                $exps = $eIds !== [] ? Expense::query()->where('tenantId', $tenantId)->whereIn('id', $eIds)->where('clientId', $client->id)->whereNull('deletedAt')->where('kind', 'CLIENT_EXPENSE')->where('status', 'TO_REIMBURSE')->whereNull('billId')->get(['id', 'value']) : collect();
                if ($hons->count() !== count($hIds) || $exps->count() !== count($eIds)) {
                    throw $unavailable();
                }
                $totals = $this->computeTotals(self::sumCents($hons), self::sumCents($exps), $tax);
                // Numeração atômica por escritório (doc 03 §5.2 regra 5): a linha fica bloqueada até o commit.
                $number = (int) Db::app()->selectOne(
                    'INSERT INTO "OfficeBillingSettings" ("tenantId", "nextInvoiceNumber", "taxes", "simplesNacional")
                     VALUES (?, 2, ?::jsonb, false)
                     ON CONFLICT ("tenantId") DO UPDATE SET "nextInvoiceNumber" = "OfficeBillingSettings"."nextInvoiceNumber" + 1
                     RETURNING "nextInvoiceNumber" - 1 AS "number"',
                    [$tenantId, json_encode(Money::DEFAULT_TAX_RULES)],
                )->number;
                $id = (string) Str::uuid();
                Bill::query()->create([
                    'id' => $id,
                    'tenantId' => $tenantId,
                    'number' => $number,
                    'clientId' => $client->id,
                    'issueDate' => BillingUtil::dateOf(BillingUtil::todayIsoSP()),
                    'dueDate' => BillingUtil::dateOf($input['dueDate']),
                    'grossValue' => $totals['gross'],
                    'taxes' => $totals['taxes'],
                    'netValue' => $totals['net'],
                    'status' => 'OPEN',
                    'notes' => $input['notes'],
                ]);
                $claimedH = $hIds !== [] ? Honorary::query()->where('tenantId', $tenantId)->whereIn('id', $hIds)->whereNull('deletedAt')->where('status', 'TO_BILL')->whereNull('billId')->update(['status' => 'BILLED', 'billId' => $id]) : 0;
                $claimedE = $eIds !== [] ? Expense::query()->where('tenantId', $tenantId)->whereIn('id', $eIds)->whereNull('deletedAt')->where('status', 'TO_REIMBURSE')->whereNull('billId')->update(['status' => 'BILLED', 'billId' => $id]) : 0;
                if ($claimedH !== count($hIds) || $claimedE !== count($eIds)) {
                    throw $unavailable();
                }
                $entry = FinancialEntry::query()->create([
                    'tenantId' => $tenantId,
                    'direction' => 'IN',
                    'kind' => 'HONORARY',
                    'settled' => false,
                    'dueDate' => BillingUtil::dateOf($input['dueDate']),
                    'counterpartId' => $client->id,
                    'description' => "Fatura nº $number — {$client->name}",
                    'value' => $totals['net'],
                    'categoryId' => $categoryId,
                    'accountId' => $accountId,
                    'billId' => $id,
                    'createdById' => $userId,
                ]);
                Bill::query()->where('id', $id)->where('tenantId', $tenantId)->update(['entryId' => $entry->id]);
                $this->audit->log(['action' => 'financial.bill.create', 'entity' => 'Bill', 'entityId' => $id, 'after' => ['number' => $number, 'clientId' => $client->id, 'gross' => $totals['gross'], 'net' => $totals['net'], 'items' => count($hIds) + count($eIds)]], 'pgsql');

                return $id;
            });

            return $this->get($billId);
        } catch (UniqueConstraintViolationException) {
            throw Errors::conflict('BILL_NUMBER_TAKEN', 'O número da próxima fatura já está em uso. Ajuste a numeração em Financeiro › Configurações › Faturamento.');
        }
    }

    // ------------------------------------------------------------------ consulta

    public function list(array $q): array
    {
        $query = Bill::query()->with('client:id,name');
        if (Js::truthy($q['month'] ?? null)) {
            $range = BillingUtil::monthRange($q['month']);
            $query->where('issueDate', '>=', $range['gte'])->where('issueDate', '<', $range['lt']);
        }
        if (! empty($q['status'])) {
            $query->whereIn('status', $q['status']);
        }
        if (Js::truthy($q['clientId'] ?? null)) {
            $query->where('clientId', $q['clientId']);
        }
        $term = Js::trim((string) ($q['q'] ?? ''));
        if ($term !== '') {
            $like = '%'.Db::likeEscape($term).'%';
            $query->where(static function ($w) use ($term, $like) {
                $w->whereHas('client', static fn ($c) => $c->whereRaw(Db::textLike('name'), [$like]));
                // A coluna é integer: um CPF ou telefone não cabe nela e não é número de fatura.
                if (preg_match('/^\d+$/D', $term) && Js::number($term) <= 2147483647) {
                    $w->orWhere('number', Js::number($term));
                }
            });
        }
        $rows = $query->orderBy('number', 'desc')->get();
        $entryIds = $rows->pluck('entryId')->filter(Js::truthy(...))->values()->all();
        $entries = $entryIds !== [] ? FinancialEntry::query()->whereIn('id', $entryIds)->get(['id', 'settled', 'settledAt', 'accountId'])->keyBy('id') : collect();
        $gross = 0;
        $net = 0;
        $paid = 0;
        $items = [];
        foreach ($rows as $b) {
            $items[] = array_merge($b->toArray(), ['entry' => $b->entryId ? $entries->get($b->entryId)?->toArray() : null, 'statusLabel' => Schemas::BILL_STATUS_LABEL[$b->status] ?? $b->status]);
            if ($b->status === 'CANCELED') {
                continue;
            }
            $gross += Money::toCents($b->grossValue);
            $net += Money::toCents($b->netValue);
            if ($b->status === 'PAID') {
                $paid += Money::toCents($b->netValue);
            }
        }

        return ['items' => $items, 'count' => count($items), 'totals' => ['gross' => Money::fromCents($gross), 'net' => Money::fromCents($net), 'paid' => Money::fromCents($paid)]];
    }

    private function find(string $id): Bill
    {
        $b = Bill::query()->where('id', $id)->first();
        if (! $b) {
            throw Errors::notFound('Fatura não encontrada.');
        }

        return $b;
    }

    public function get(string $id): array
    {
        $b = Bill::query()->with([
            'client:id,name,kind,documents,emails',
            'honoraries' => static fn ($h) => $h->with(self::MATTER_CNJ)->orderBy('dueDate'),
            'expenses' => static fn ($e) => $e->with(self::MATTER_CNJ)->orderBy('date'),
        ])->where('id', $id)->first();
        if (! $b) {
            throw Errors::notFound('Fatura não encontrada.');
        }
        $entry = $b->entryId
            ? FinancialEntry::query()->with('account:id,name,chargeProvider,chargeEnabled')->where('id', $b->entryId)
                ->first(['id', 'settled', 'settledAt', 'accountId', 'deletedAt', 'chargeStatus', 'chargeUrl', 'boletoUrl', 'identificationField', 'pixPayload'])
            : null;

        return array_merge($b->toArray(), [
            'honoraries' => $b->honoraries->map(self::withMatterLabel(...))->all(),
            'expenses' => $b->expenses->map(self::withMatterLabel(...))->all(),
            'entry' => $entry?->toArray(),
            'statusLabel' => Schemas::BILL_STATUS_LABEL[$b->status] ?? $b->status,
        ]);
    }

    // ------------------------------------------------------------------ baixa / reabertura / cancelamento

    /**
     * Trava o lançamento e depois a fatura, na ordem do evento do provedor (`TenantAsaasService::applyEvent`), e relê a
     * fatura: a situação conferida antes da transação pode ter mudado por outra pessoa ou por um pagamento.
     */
    private function lock(Bill $b): Bill
    {
        if ($b->entryId) {
            FinancialEntry::query()->where('id', $b->entryId)->where('tenantId', $b->tenantId)->lockForUpdate()->value('id');
        }

        return Bill::query()->where('id', $b->id)->where('tenantId', $b->tenantId)->lockForUpdate()->first() ?? throw Errors::notFound('Fatura não encontrada.');
    }

    private static function assertCancelable(Bill $b): void
    {
        if ($b->status === 'PAID') {
            throw Errors::conflict('BILL_PAID', 'Fatura paga não pode ser cancelada. Desfaça o pagamento antes.');
        }
        if ($b->status === 'CANCELED') {
            throw Errors::conflict('BILL_CANCELED', 'Esta fatura já foi cancelada.');
        }
        if (self::chargeReceived($b)) {
            throw Errors::conflict('BILL_HAS_CHARGE', 'A cobrança desta fatura já foi paga no provedor de cobrança. Marque a fatura como paga ou, se o valor foi devolvido, faça o estorno no provedor antes de cancelar.');
        }
        if (Js::truthy($b->chargeExternalId) && self::activeCharge($b->chargeStatus)) {
            throw Errors::conflict('BILL_HAS_CHARGE', 'Esta fatura possui uma cobrança em andamento no provedor de cobrança. Cancele a cobrança antes.');
        }
    }

    private static function assertPayable(Bill $b, ?bool $cancelCharge): void
    {
        if ($b->status === 'CANCELED') {
            throw Errors::conflict('BILL_CANCELED', 'Fatura cancelada não pode ser marcada como paga.');
        }
        if ($cancelCharge !== false && self::hasOpenCharge($b) && self::chargeReachable($b)) {
            throw Errors::conflict('BILL_HAS_CHARGE', 'Esta fatura tem uma cobrança em aberto no provedor de cobrança. Cancele a cobrança antes de marcar como paga, para o cliente não pagar duas vezes.');
        }
    }

    private static function hasOpenCharge(Bill $b): bool
    {
        return Js::truthy($b->chargeExternalId) && self::chargeAwaitsPayment($b->chargeStatus);
    }

    /**
     * A conta ainda usa o provedor que emitiu a cobrança: dá para cancelá-la por aqui, e o pagamento dela é reconhecido.
     * Sem isso, a cobrança em aberto não trava a baixa, senão a fatura ficaria sem saída.
     */
    private static function chargeReachable(Bill $b): bool
    {
        $account = $b->entryId ? FinancialEntry::query()->with('account:id,chargeProvider,chargeEnabled')->where('id', $b->entryId)->first(['id', 'accountId'])?->account : null;

        return $account?->chargeEnabled && ChargeProviderRegistry::providerOf($account) === ChargeProviderRegistry::providerOf($b);
    }

    /** Cancela no provedor a cobrança da fatura recebida por fora; a recusa interrompe a baixa. */
    private function cancelOpenCharge(string $id): void
    {
        try {
            $this->charges->cancelCharge('bill', $id);
        } catch (AppError $e) {
            throw Errors::conflict('BILL_CHARGE_CANCEL_FAILED', 'A fatura não foi marcada como paga porque a cobrança em aberto não pôde ser cancelada. '.$e->getMessage());
        }
    }

    /**
     * Pagamento confirmado pelo provedor: só o estorno dele desfaz a baixa. É toda cobrança que não está em aberto nem
     * morta, o que inclui a recuperada, a contestada e a que espera o estorno.
     */
    private static function chargeReceived(Bill $b): bool
    {
        return Js::truthy($b->chargeExternalId) && self::activeCharge($b->chargeStatus) && ! self::chargeAwaitsPayment($b->chargeStatus);
    }

    private static function assertReopenable(Bill $b): void
    {
        if ($b->status !== 'PAID') {
            throw Errors::conflict('BILL_NOT_PAID', 'A fatura não está paga.');
        }
        if (self::chargeReceived($b)) {
            throw Errors::conflict('BILL_PAID_BY_CHARGE', 'Este pagamento foi confirmado pelo provedor de cobrança e não pode ser desfeito aqui. Faça o estorno no provedor: a fatura volta a ficar em aberto quando ele for confirmado.');
        }
    }

    /**
     * Marca a fatura como paga: baixa o lançamento e os itens (honorário recebe o valor líquido proporcional).
     * `$inTransaction` equivale ao `client` do original: quem já abriu `Db::tx` grava na transação ambiente.
     * Com boleto/PIX em aberto, `$cancelCharge` decide: `true` cancela a cobrança antes da baixa, `false` a mantém e
     * `null` recusa, salvo se a conta perdeu o provedor que a emitiu.
     */
    public function markPaid(string $id, string $date, ?string $accountId = null, bool $inTransaction = false, ?bool $cancelCharge = null): array
    {
        $b = $this->find($id);
        if ($b->status === 'PAID') {
            return $this->get($id);
        }
        if (Js::truthy($accountId)) {
            $a = FinancialAccount::query()->where('id', $accountId)->first(['isActive']);
            if (! $a) {
                throw Errors::field('accountId', 'Conta não encontrada');
            }
            if (! $a->isActive) {
                throw Errors::field('accountId', 'Conta inativa');
            }
        }
        if ($cancelCharge && self::hasOpenCharge($b)) {
            $this->cancelOpenCharge($id);
        } elseif (Js::truthy($accountId) && self::hasOpenCharge($b) && self::chargeReachable($b)
            && FinancialEntry::query()->where('id', $b->entryId)->value('accountId') !== $accountId) {
            // O pagamento do boleto só é reconhecido na conta que o emitiu (`TenantAsaasService::applyEvent`).
            throw Errors::field('accountId', 'Com a cobrança em aberto, o recebimento fica na conta que a emitiu. Cancele a cobrança para receber em outra conta.');
        }
        $run = function () use ($b, $id, $date, $accountId, $cancelCharge) {
            $tenantId = Ctx::tenantId();
            $b = $this->lock($b);
            if ($b->status === 'PAID') {
                return;
            }
            self::assertPayable($b, $cancelCharge);
            $ratio = BillingUtil::netRatio($b->taxes);
            Bill::query()->where('id', $id)->where('tenantId', $tenantId)->update(['status' => 'PAID', 'paidAt' => BillingUtil::dateOf($date)]);
            $previousAccount = $b->entryId ? FinancialEntry::query()->where('id', $b->entryId)->value('accountId') : null;
            if ($b->entryId) {
                FinancialEntry::query()->where('id', $b->entryId)->where('tenantId', $tenantId)->update(['settled' => true, 'settledAt' => BillingUtil::dateOf($date)] + (Js::truthy($accountId) ? ['accountId' => $accountId] : []));
            }
            foreach (Honorary::query()->where('tenantId', $tenantId)->where('billId', $id)->get(['id', 'value']) as $h) {
                Honorary::query()->where('id', $h->id)->where('tenantId', $tenantId)->update(['status' => 'RECEIVED', 'receivedValue' => BillingUtil::receivedValue($h->value, $ratio)]);
            }
            Expense::query()->where('tenantId', $tenantId)->where('billId', $id)->update(['status' => 'REIMBURSED']);
            $this->audit->log(['action' => 'financial.bill.markPaid', 'entity' => 'Bill', 'entityId' => $id, 'before' => ['status' => $b->status, 'accountId' => $previousAccount], 'after' => ['status' => 'PAID', 'date' => $date, 'accountId' => $accountId]], 'pgsql');
        };
        if ($inTransaction) {
            $run();
        } else {
            Db::tx($run);
        }

        return $this->get($id);
    }

    /**
     * Conta que a baixa manual trocou, para a reabertura devolvê-la: na conta errada, o boleto não pode ser reemitido e o
     * pagamento dele não é reconhecido. Conta mudada depois da baixa fica como está.
     *
     * @return array{accountId?: string}
     */
    private function accountBeforePayment(Bill $b): array
    {
        $payment = AuditLog::query()->where('entity', 'Bill')->where('entityId', $b->id)->where('action', 'financial.bill.markPaid')->orderByDesc('createdAt')->first(['before', 'after']);
        $previous = data_get($payment?->before, 'accountId');
        $used = data_get($payment?->after, 'accountId');
        if (! Js::truthy($previous) || ! Js::truthy($used) || $previous === $used) {
            return [];
        }
        $unchanged = FinancialEntry::query()->where('id', $b->entryId)->where('accountId', $used)->exists();

        return $unchanged && FinancialAccount::query()->where('id', $previous)->exists() ? ['accountId' => $previous] : [];
    }

    /** Desfaz a baixa manual (a do provedor só se desfaz pelo estorno): fatura volta a Em aberto/Vencida e itens a Faturado. */
    public function reopen(string $id): array
    {
        $b = $this->find($id);
        self::assertReopenable($b);
        Db::tx(function () use ($b, $id) {
            $tenantId = Ctx::tenantId();
            $b = $this->lock($b);
            self::assertReopenable($b);
            $status = strcmp(BillingUtil::isoOf($b->dueDate), BillingUtil::todayIsoSP()) < 0 ? 'OVERDUE' : 'OPEN';
            Bill::query()->where('id', $id)->where('tenantId', $tenantId)->update(['status' => $status, 'paidAt' => null]);
            if ($b->entryId) {
                FinancialEntry::query()->where('id', $b->entryId)->where('tenantId', $tenantId)->update(['settled' => false, 'settledAt' => null] + $this->accountBeforePayment($b));
            }
            Honorary::query()->where('tenantId', $tenantId)->where('billId', $id)->update(['status' => 'BILLED', 'receivedValue' => null]);
            Expense::query()->where('tenantId', $tenantId)->where('billId', $id)->update(['status' => 'BILLED']);
            $this->audit->log(['action' => 'financial.bill.reopen', 'entity' => 'Bill', 'entityId' => $id, 'before' => ['status' => 'PAID'], 'after' => ['status' => $status]], 'pgsql');
        });

        return $this->get($id);
    }

    public function cancel(string $id): array
    {
        $b = $this->find($id);
        self::assertCancelable($b);
        Db::tx(function () use ($b, $id) {
            $tenantId = Ctx::tenantId();
            $b = $this->lock($b);
            self::assertCancelable($b);
            Honorary::query()->where('tenantId', $tenantId)->where('billId', $id)->update(['status' => 'TO_BILL', 'billId' => null, 'receivedValue' => null]);
            Expense::query()->where('tenantId', $tenantId)->where('billId', $id)->update(['status' => 'TO_REIMBURSE', 'billId' => null]);
            if ($b->entryId) {
                FinancialEntry::query()->where('id', $b->entryId)->where('tenantId', $tenantId)->update(['deletedAt' => Carbon::now()]);
            }
            Bill::query()->where('id', $id)->where('tenantId', $tenantId)->update(['status' => 'CANCELED']);
            $this->audit->log(['action' => 'financial.bill.cancel', 'entity' => 'Bill', 'entityId' => $id, 'before' => ['status' => $b->status, 'number' => $b->number]], 'pgsql');
        });

        return $this->get($id);
    }

    // ------------------------------------------------------------------ PDF

    public function pdf(string $id, string $layout): Response
    {
        $b = $this->get($id);
        $tenant = Tenant::admin()->where('id', Ctx::tenantId())->first(['name', 'document']);
        $docs = (array) ($b['client']['documents'] ?? []);
        $doc = $docs['cpf'] ?? $docs['cnpj'] ?? null;
        $taxes = is_array($b['taxes']) ? $b['taxes'] : [];
        $ref = static fn (?array $m) => $m ? (Js::truthy($m['cnjNumber'] ?? null) ? $m['title'].' ('.Validators::formatCnj($m['cnjNumber']).')' : $m['title']) : '—';
        $hon = array_map(static fn (array $h) => [Reports::fmtDate($h['dueDate']), $h['description'], $ref($h['matter']), Reports::fmtMoney($h['value'])], $b['honoraries']);
        $exp = array_map(static fn (array $e) => [Reports::fmtDate($e['date']), $e['description'], $ref($e['matter']), Reports::fmtMoney($e['value'])], $b['expenses']);
        $cols = [
            ['header' => 'Data', 'width' => 14],
            ['header' => 'Descrição', 'width' => 46],
            ['header' => 'Processo/caso', 'width' => 26],
            ['header' => 'Valor', 'width' => 16, 'align' => 'right'],
        ];
        $docNumber = is_string($doc) ? $doc : (is_array($doc) ? ($doc['number'] ?? '') : (string) $doc);
        $blocks = [[
            'kind' => 'fields',
            'items' => [
                ['Cliente', $b['client']['name']],
                ['CPF/CNPJ', Js::truthy($doc) ? Validators::formatCpfCnpj((string) $docNumber) : null],
                ['Emissão', Reports::fmtDate($b['issueDate'])],
                ['Vencimento', Reports::fmtDate($b['dueDate'])],
                ['Situação', $b['statusLabel'].(Js::truthy($b['paidAt']) ? ' em '.Reports::fmtDate($b['paidAt']) : '')],
            ],
        ]];
        if ($layout === 'grouped') {
            $typed = [
                ...array_map(static fn (array $r) => [$r[0], "Honorário — {$r[1]}", $r[2], $r[3]], $hon),
                ...array_map(static fn (array $r) => [$r[0], "Despesa — {$r[1]}", $r[2], $r[3]], $exp),
            ];
            array_push($blocks, ['kind' => 'heading', 'text' => 'Itens da fatura'], ['kind' => 'table', 'columns' => $cols, 'rows' => $typed]);
        } else {
            $section = static function (string $title, array $rows, int $subtotal) use (&$blocks, $cols) {
                if ($rows === []) {
                    return;
                }
                array_push($blocks, ['kind' => 'heading', 'text' => $title], ['kind' => 'table', 'columns' => $cols, 'rows' => [...$rows, ['', 'Subtotal', '', Reports::fmtMoney(Money::fromCents($subtotal))]]]);
            };
            $section('Honorários', $hon, array_sum(array_map(static fn (array $h) => Money::toCents($h['value']), $b['honoraries'])));
            $section('Despesas (reembolso)', $exp, array_sum(array_map(static fn (array $e) => Money::toCents($e['value']), $b['expenses'])));
        }
        $open = in_array($b['status'], ['OPEN', 'OVERDUE'], true);
        $taxRows = [];
        foreach (is_array($taxes['items'] ?? null) ? $taxes['items'] : [] as $t) {
            if (Js::truthy($t['applied'] ?? null)) {
                $taxRows[] = ["Retenção {$t['name']} (".implode(',', explode('.', (string) $t['pct'], 2)).'%)', '- '.Reports::fmtMoney($t['value'])];
            }
        }
        array_push($blocks,
            ['kind' => 'heading', 'text' => 'Totais'],
            [
                'kind' => 'table',
                'columns' => [['header' => 'Descrição', 'width' => 70], ['header' => 'Valor', 'width' => 30, 'align' => 'right']],
                'rows' => [['Valor bruto', Reports::fmtMoney($b['grossValue'])], ...$taxRows, [$open ? 'Valor líquido a pagar' : 'Valor líquido', Reports::fmtMoney($b['netValue'])]],
            ],
        );
        if (Js::truthy($taxes['simplesNacional'] ?? null)) {
            $blocks[] = ['kind' => 'text', 'text' => 'Sem retenção de impostos (Simples Nacional).', 'muted' => true];
        }
        if (Js::truthy($b['notes'])) {
            array_push($blocks, ['kind' => 'heading', 'text' => 'Observações'], ['kind' => 'text', 'text' => $b['notes']]);
        }
        $payable = $open && self::chargeAwaitsPayment($b['chargeStatus']);
        if ($payable && Js::truthy($b['identificationField'])) {
            array_push($blocks, ['kind' => 'heading', 'text' => 'Linha digitável'], ['kind' => 'text', 'text' => $b['identificationField']]);
        }
        if ($payable && Js::truthy($b['chargeUrl'])) {
            $blocks[] = ['kind' => 'text', 'text' => "Pague online: {$b['chargeUrl']}"];
        }
        $options = ['title' => "Fatura nº {$b['number']}", 'blocks' => $blocks];
        $subtitle = Js::truthy($tenant?->document) ? "{$tenant->name} — ".Validators::formatCpfCnpj($tenant->document) : $tenant?->name;
        if ($subtitle !== null) {
            $options['subtitle'] = $subtitle;
        }
        if ($tenant?->name !== null) {
            $options['office'] = $tenant->name;
        }

        return Http::sendFile(Reports::buildPdf($options), "fatura-{$b['number']}.pdf", Http::PDF);
    }

    // ------------------------------------------------------------------ job: faturas vencidas

    /**
     * Marca as vencidas e avisa quem cuida do financeiro, na mesma transação: sem o aviso gravado, a fatura continua em
     * aberto e entra na próxima rodada. A que o evento do provedor já marcou como vencida avisa aqui, uma vez por vencimento.
     *
     * @return array{overdue: int, failed: int}
     */
    public function markOverdue(?DateTimeInterface $now = null): array
    {
        $today = BillingUtil::dateOf(BillingUtil::todayIsoSP($now));
        $due = Bill::admin()->with('client:id,name')->where('dueDate', '<', $today)
            ->where(static fn ($q) => $q->where('status', 'OPEN')
                ->orWhere(static fn ($w) => $w->where('status', 'OVERDUE')->where('dueDate', '>=', $today->copy()->subDays(self::OVERDUE_NOTICE_DAYS))))
            ->get(['id', 'tenantId', 'number', 'netValue', 'clientId', 'status', 'dueDate']);
        $failed = 0;
        foreach ($due->groupBy('tenantId') as $tenantId => $bills) {
            $tenantId = (string) $tenantId;
            // Falha de um escritório não deixa os seguintes com faturas OPEN até o próximo ciclo (REL-06).
            try {
                Ctx::runAsTenant($tenantId, function () use ($tenantId, $bills) {
                    foreach (Db::tx(fn () => $this->overdueAlerts($tenantId, $bills)) as $userId => $alertIds) {
                        try {
                            $this->events->publish($userId, 'alert.created', ['category' => 'FINANCIAL', 'count' => count($alertIds)]);
                        } catch (Throwable) {
                            // O aviso em tempo real não é a fonte de verdade.
                        }
                        $this->push->queue($tenantId, $userId, $alertIds, ['prefKey' => 'financial']);
                    }
                });
            } catch (Throwable $e) {
                $failed++;
                Log::error("bills.overdue: falha no escritório $tenantId: {$e->getMessage()}");
            }
        }
        $overdue = $due->where('status', 'OPEN')->count();
        if ($overdue) {
            Log::info("bills.overdue: $overdue fatura(s) vencida(s)");
        }

        return ['overdue' => $overdue, 'failed' => $failed];
    }

    /**
     * @param  Collection<int, Bill>  $bills
     * @return array<string, list<string>> avisos gravados, por usuário
     */
    private function overdueAlerts(string $tenantId, Collection $bills): array
    {
        $ids = $bills->pluck('id')->all();
        Bill::query()->whereIn('id', $ids)->where('status', 'OPEN')->update(['status' => 'OVERDUE']);
        // Paga ou cancelada depois da leitura: não avisa.
        $bills = $bills->whereIn('id', Bill::query()->whereIn('id', $ids)->where('status', 'OVERDUE')->pluck('id')->all());
        $users = Membership::admin()->where('tenantId', $tenantId)->where('status', 'ACTIVE')->where('canAccessFinancial', true)->where('isCustomerPortal', false)->pluck('userId')->all();
        // Quem desligou "Financeiro" em Meu perfil › Notificações não recebe o aviso de fatura vencida.
        $users = AlertsService::withInApp($users, 'financial');
        if ($users === [] || $bills->isEmpty()) {
            return [];
        }
        $link = static fn (Bill $b) => "/app/financial/bills?bill={$b->id}";
        $key = static fn (Bill $b) => "bill-overdue:{$b->id}:".BillingUtil::isoOf($b->dueDate);
        // Os avisos gravados antes da chave se reconhecem pelo link e pelo título.
        $sent = [];
        foreach (Alert::query()->where('category', 'FINANCIAL')->where(static fn ($q) => $q->whereIn('dedupeKey', $bills->map($key)->all())
            ->orWhere(static fn ($w) => $w->whereNull('dedupeKey')->whereIn('link', $bills->where('status', 'OVERDUE')->map($link)->all())->where('title', 'like', 'Fatura nº % vencida')))
            ->get(['userId', 'dedupeKey', 'link']) as $a) {
            $sent[$a->userId][$a->dedupeKey ?? $a->link] = true;
        }
        $alerts = [];
        $alertIds = [];
        foreach ($users as $userId) {
            foreach ($bills as $b) {
                if (isset($sent[$userId][$key($b)]) || isset($sent[$userId][$link($b)])) {
                    continue;
                }
                $alerts[] = [
                    'id' => $alertIds[$userId][] = Cuid::generate(),
                    'tenantId' => $tenantId,
                    'userId' => $userId,
                    'category' => 'FINANCIAL',
                    'title' => "Fatura nº {$b->number} vencida",
                    'body' => "{$b->client->name} — ".Reports::fmtMoney($b->netValue),
                    'link' => $link($b),
                    'dedupeKey' => $key($b),
                ];
            }
        }
        Alert::insertRows($alerts);

        return $alertIds;
    }
}
