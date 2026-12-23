<?php

namespace App\Modules\Financial;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\CostCenter;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\ProviderCharge;
use App\Models\ProviderStatementLine;
use App\Models\Transfer;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Billing\BillingUtil;
use Collator;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB as Database;
use PDOException;

/** Contas financeiras, categorias e centros de custo (settings.service.ts). */
class FinancialSettingsService
{
    /** Campos públicos da conta (nunca expõe a credencial de cobrança cifrada nem o hash do token do webhook). */
    public const ACCOUNT_SELECT = [
        'id', 'name', 'kind', 'isDefault', 'isActive', 'startDate', 'openingBalance', 'bankCode', 'agency',
        'accountNumber', 'managerContactId', 'chargeProvider', 'chargeEnabled', 'chargeWalletId', 'chargeEnvironment', 'chargeKeyLast4',
        'chargeStatus', 'chargeCredentialedAt', 'chargeLastCheckAt', 'chargeLastEventAt',
    ];

    /** Categoria técnica usada pelos lançamentos de transferência (oculta das listas e selects). */
    public const TRANSFER_CATEGORY = 'TRANSFER';

    public function __construct(private AuditService $audit) {}

    private static function collator(): Collator
    {
        return new Collator('pt_BR');
    }

    /** O que impede a exclusão do cadastro, para a mensagem: a chave estrangeira também vale para lançamento já excluído. */
    private static function blockingEntries(string $column, string $id): ?string
    {
        $entries = FinancialEntry::query()->where($column, $id);
        if (! $entries->clone()->exists()) {
            return null;
        }

        return $entries->whereNull('deletedAt')->exists() ? 'lançamentos' : 'lançamentos já excluídos, que continuam no histórico,';
    }

    // ------------------------------------------------------------------ contas

    /** @return list<array<string, mixed>> */
    public function listAccounts(): array
    {
        $accounts = FinancialAccount::query()->orderBy('isDefault', 'desc')->orderBy('name')->get(self::ACCOUNT_SELECT);
        $sums = FinancialEntry::query()->whereNull('deletedAt')->groupBy('accountId', 'direction', 'settled')
            ->get(['accountId', 'direction', 'settled', Database::raw('sum('.EntryValue::sql().') as "total"')]);
        $managerIds = $accounts->pluck('managerContactId')->filter(Js::truthy(...))->values()->all();
        $managers = $managerIds !== [] ? Contact::query()->whereIn('id', $managerIds)->get(['id', 'name'])->keyBy('id') : collect();

        return $accounts->map(static function (FinancialAccount $a) use ($sums, $managers) {
            $balance = Money::toCents($a->openingBalance);
            $pendingIn = 0;
            $pendingOut = 0;
            foreach ($sums->where('accountId', $a->id) as $s) {
                $v = Money::toCents($s->total);
                if ($s->settled) {
                    $balance += $s->direction === 'IN' ? $v : -$v;
                } elseif ($s->direction === 'IN') {
                    $pendingIn += $v;
                } else {
                    $pendingOut += $v;
                }
            }

            return array_merge($a->toArray(), [
                'manager' => $a->managerContactId ? $managers->get($a->managerContactId)?->toArray() : null,
                'balance' => Money::fromCents($balance),
                'pendingIn' => Money::fromCents($pendingIn),
                'pendingOut' => Money::fromCents($pendingOut),
                'forecastBalance' => Money::fromCents($balance + $pendingIn - $pendingOut),
            ]);
        })->values()->all();
    }

    public function getAccount(string $id): array
    {
        foreach ($this->listAccounts() as $account) {
            if ($account['id'] === $id) {
                return $account;
            }
        }
        throw Errors::notFound('Conta não encontrada.');
    }

    private function assertManager(?string $id): void
    {
        if (Js::truthy($id) && ! Contact::query()->where('id', $id)->whereNull('deletedAt')->first(['id'])) {
            throw Errors::field('managerContactId', 'Contato não encontrado');
        }
    }

    /** @return array<string, mixed> */
    private static function accountData(array $input): array
    {
        $checking = $input['kind'] === 'CHECKING';

        return [
            'name' => $input['name'],
            'kind' => $input['kind'],
            'startDate' => Js::truthy($input['startDate']) ? BillingUtil::dateOf($input['startDate']) : null,
            'openingBalance' => $input['openingBalance'],
            'bankCode' => $checking ? $input['bankCode'] : null,
            'agency' => $checking ? $input['agency'] : null,
            'accountNumber' => $checking ? $input['accountNumber'] : null,
            'managerContactId' => $checking ? $input['managerContactId'] : null,
        ];
    }

    /** Uma conta padrão por escritório: quem cria ou altera conta espera a gravação anterior terminar. */
    private static function lockDefault(string $tenantId): void
    {
        Db::app()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$tenantId:default-account"]);
    }

    public function createAccount(array $input): array
    {
        $this->assertManager($input['managerContactId']);
        $created = Db::tx(function () use ($input) {
            $tenantId = Ctx::tenantId();
            self::lockDefault($tenantId);
            $isDefault = $input['isDefault'] || ! FinancialAccount::query()->where('isDefault', true)->exists();
            if ($isDefault) {
                FinancialAccount::query()->where('tenantId', $tenantId)->where('isDefault', true)->update(['isDefault' => false]);
            }

            return FinancialAccount::query()->create(['tenantId' => $tenantId, 'isDefault' => $isDefault, 'isActive' => $isDefault ? true : $input['isActive']] + self::accountData($input));
        });
        $this->audit->log(['action' => 'financial.account.create', 'entity' => 'FinancialAccount', 'entityId' => $created->id, 'after' => ['name' => $input['name'], 'kind' => $input['kind']]]);

        return $this->getAccount($created->id);
    }

    /** `$input` traz só o que muda; o resto fica como está. */
    public function updateAccount(string $id, array $input): array
    {
        $before = Db::tx(function () use ($id, &$input) {
            $tenantId = Ctx::tenantId();
            self::lockDefault($tenantId);
            $before = FinancialAccount::query()->where('id', $id)->first(self::ACCOUNT_SELECT);
            if (! $before) {
                throw Errors::notFound('Conta não encontrada.');
            }
            if (isset($input['managerContactId']) && $input['managerContactId'] !== $before->managerContactId) {
                $this->assertManager($input['managerContactId']);
            }
            $input += ['startDate' => $before->startDate ? BillingUtil::isoOf($before->startDate) : null]
                + $before->only(['name', 'kind', 'isDefault', 'isActive', 'openingBalance', 'bankCode', 'agency', 'accountNumber', 'managerContactId']);
            if ($before->isDefault && ! $input['isDefault']) {
                throw Errors::rule('ACCOUNT_DEFAULT_REQUIRED', 'Defina outra conta como padrão antes de alterar esta.');
            }
            if (($before->isDefault || $input['isDefault']) && ! $input['isActive']) {
                throw Errors::rule('ACCOUNT_DEFAULT_INACTIVE', 'A conta padrão não pode ser desativada.');
            }
            if ($input['isDefault'] && ! $before->isDefault) {
                FinancialAccount::query()->where('tenantId', $tenantId)->where('isDefault', true)->update(['isDefault' => false]);
            }
            FinancialAccount::query()->where('id', $id)->where('tenantId', $tenantId)->update(['isDefault' => $input['isDefault'], 'isActive' => $input['isActive']] + self::accountData($input));

            return $before;
        });
        $this->audit->log(['action' => 'financial.account.update', 'entity' => 'FinancialAccount', 'entityId' => $id, 'before' => $before->toArray(), 'after' => $input]);

        return $this->getAccount($id);
    }

    public function deleteAccount(string $id): void
    {
        $credentialed = FinancialAccount::query()->where('id', $id)->where('chargeEnabled', true)->where('isDefault', false)->exists();
        $transfers = static fn () => Transfer::query()->where(static fn ($w) => $w->where('fromAccountId', $id)->orWhere('toAccountId', $id));
        $hasEntries = static fn (string $what) => Errors::conflict('ACCOUNT_HAS_ENTRIES', "Esta conta possui $what e não pode ser excluída. Você pode desativá-la.");
        // O provedor deixa de notificar uma conta que não existe mais. Só com a exclusão já possível: a recusa não pode custar a credencial.
        if ($credentialed && ! self::blockingEntries('accountId', $id) && ! $transfers()->exists()) {
            app(TenantAsaasService::class)->disconnect($id);
        }
        try {
            // Tudo na mesma transação, com a conta travada: um lançamento novo não entra entre a conferência e a exclusão,
            // e espelho e extrato não saem sem a conta (§10.7 da revisão funcional).
            Db::tx(function () use ($id, $hasEntries, $transfers) {
                $a = FinancialAccount::query()->where('id', $id)->lockForUpdate()->first(self::ACCOUNT_SELECT);
                if (! $a) {
                    throw Errors::notFound('Conta não encontrada.');
                }
                if ($a->isDefault) {
                    throw Errors::rule('ACCOUNT_DEFAULT', 'A conta padrão não pode ser excluída.');
                }
                if ($what = self::blockingEntries('accountId', $id)) {
                    throw $hasEntries($what);
                }
                if ($transfers()->exists()) {
                    throw $hasEntries('transferências');
                }
                // Espelho das cobranças e extrato do provedor são cópias locais: saem com a conta.
                ProviderCharge::query()->where('accountId', $id)->delete();
                ProviderStatementLine::query()->where('accountId', $id)->delete();
                FinancialAccount::query()->where('id', $id)->delete();
                $this->audit->log(['action' => 'financial.account.delete', 'entity' => 'FinancialAccount', 'entityId' => $id, 'before' => $a->toArray()], 'pgsql');
            });
        } catch (QueryException|PDOException $e) {
            // Referência gravada por um caminho que não respeitou a trava: a FK recusa (no comando ou, se diferida, no
            // commit) e a transação desfaz tudo.
            if (($e->errorInfo[0] ?? null) === '23503') {
                throw $hasEntries('lançamentos');
            }
            throw $e;
        }
    }

    public function defaultAccount(): string
    {
        $a = FinancialAccount::query()->where('isDefault', true)->where('isActive', true)->first(['id'])
            ?? FinancialAccount::query()->where('isActive', true)->orderBy('name')->first(['id']);
        if (! $a) {
            throw Errors::rule('NO_ACCOUNT', 'Cadastre uma conta financeira ativa.');
        }

        return $a->id;
    }

    // ------------------------------------------------------------------ categorias

    /** @return array{count: int, items: list<array<string, mixed>>} */
    public function listCategories(): array
    {
        $rows = FinancialCategory::query()
            ->where(static fn ($w) => $w->whereNull('defaultFor')->orWhere('defaultFor', '<>', self::TRANSFER_CATEGORY))
            ->orderBy('name')->get();
        $usage = FinancialEntry::query()->whereNull('deletedAt')->groupBy('categoryId')->select('categoryId', Database::raw('count(*) as n'))->pluck('n', 'categoryId');
        $withUse = $rows->map(static fn (FinancialCategory $c) => array_merge($c->toArray(), ['entriesCount' => (int) ($usage[$c->id] ?? 0)]))->values()->all();
        $collator = self::collator();
        $byName = static fn (array $a, array $b) => $collator->compare($a['name'], $b['name']);
        $roots = array_values(array_filter($withUse, static fn (array $c) => ! Js::truthy($c['parentId'])));
        usort($roots, $byName);
        $items = array_map(static function (array $c) use ($withUse, $byName) {
            $children = array_values(array_filter($withUse, static fn (array $x) => $x['parentId'] === $c['id']));
            usort($children, $byName);

            return array_merge($c, ['children' => $children]);
        }, $roots);

        return ['count' => $rows->count(), 'items' => $items];
    }

    private function findCategory(string $id): FinancialCategory
    {
        $c = FinancialCategory::query()->where('id', $id)->first();
        if (! $c || $c->defaultFor === self::TRANSFER_CATEGORY) {
            throw Errors::notFound('Categoria não encontrada.');
        }

        return $c;
    }

    private function assertParent(?string $parentId, ?string $selfId = null): void
    {
        if (! Js::truthy($parentId)) {
            return;
        }
        if ($parentId === $selfId) {
            throw Errors::field('parentId', 'Categoria inválida');
        }
        $p = FinancialCategory::query()->where('id', $parentId)->first();
        if (! $p || $p->defaultFor === self::TRANSFER_CATEGORY) {
            throw Errors::field('parentId', 'Categoria pai não encontrada');
        }
        if (Js::truthy($p->parentId)) {
            throw Errors::field('parentId', 'Somente um nível de subcategoria é permitido');
        }
        if ($selfId !== null && FinancialCategory::query()->where('parentId', $selfId)->count()) {
            throw Errors::field('parentId', 'Uma categoria com subcategorias não pode ser subcategoria');
        }
    }

    public function createCategory(array $input): FinancialCategory
    {
        $this->assertParent($input['parentId']);
        $c = FinancialCategory::query()->create(['tenantId' => Ctx::tenantId(), 'name' => $input['name'], 'color' => $input['color'], 'parentId' => $input['parentId'], 'allowsEntries' => $input['allowsEntries'], 'status' => $input['status'], 'isSystem' => false]);
        $this->audit->log(['action' => 'financial.category.create', 'entity' => 'FinancialCategory', 'entityId' => $c->id, 'after' => $c->toArray()]);

        return $c;
    }

    public function updateCategory(string $id, array $input): FinancialCategory
    {
        $c = $this->findCategory($id);
        $before = $c->toArray();
        $input += $c->only(['name', 'color', 'parentId', 'allowsEntries', 'status']);
        $this->assertParent($input['parentId'], $id);
        if ($c->isSystem && Js::truthy($c->defaultFor) && $input['status'] === 'INACTIVE') {
            throw Errors::rule('CATEGORY_DEFAULT', 'Esta categoria é usada como padrão do sistema e não pode ser desativada.');
        }
        if ($c->isSystem && Js::truthy($c->defaultFor) && ! $input['allowsEntries']) {
            throw Errors::rule('CATEGORY_DEFAULT', 'Esta categoria é usada como padrão do sistema e precisa permitir lançamentos.');
        }
        $c->update(['name' => $input['name'], 'color' => $input['color'], 'parentId' => $c->isSystem ? $c->parentId : $input['parentId'], 'allowsEntries' => $input['allowsEntries'], 'status' => $input['status']]);
        $this->audit->log(['action' => 'financial.category.update', 'entity' => 'FinancialCategory', 'entityId' => $id, 'before' => $before, 'after' => $c->toArray()]);

        return $c;
    }

    public function deleteCategory(string $id): void
    {
        $c = $this->findCategory($id);
        if ($c->isSystem) {
            throw Errors::rule('CATEGORY_SYSTEM', 'Categorias do sistema não podem ser excluídas. Você pode desativá-las.');
        }
        if (FinancialCategory::query()->where('parentId', $id)->count()) {
            throw Errors::conflict('CATEGORY_HAS_CHILDREN', 'Exclua ou mova as subcategorias antes de excluir esta categoria.');
        }
        if ($what = self::blockingEntries('categoryId', $id)) {
            throw Errors::conflict('CATEGORY_IN_USE', "Esta categoria possui $what e não pode ser excluída. Você pode desativá-la.");
        }
        $before = $c->toArray();
        $c->delete();
        $this->audit->log(['action' => 'financial.category.delete', 'entity' => 'FinancialCategory', 'entityId' => $id, 'before' => $before]);
    }

    /** Categoria padrão (HONORARY, EXPENSE, ADVANCE_EXPENSE, STARTING_BALANCE) ou TRANSFER (criada sob demanda). */
    public function categoryFor(string $defaultFor): string
    {
        $found = FinancialCategory::query()->where('defaultFor', $defaultFor)->first(['id']);
        if ($found) {
            return $found->id;
        }
        if ($defaultFor === self::TRANSFER_CATEGORY) {
            return Db::tx(static function () {
                $tenantId = Ctx::tenantId();
                Db::app()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$tenantId:transfer-category"]);

                return (FinancialCategory::query()->where('defaultFor', self::TRANSFER_CATEGORY)->first(['id'])
                    ?? FinancialCategory::query()->create(['tenantId' => $tenantId, 'name' => 'Transferências', 'color' => '#626E85', 'defaultFor' => self::TRANSFER_CATEGORY, 'isSystem' => true, 'allowsEntries' => false]))->id;
            });
        }
        $any = FinancialCategory::query()->where('allowsEntries', true)->where('status', 'ACTIVE')->orderBy('name')->first(['id']);
        if (! $any) {
            throw Errors::rule('NO_CATEGORY', 'Cadastre uma categoria financeira.');
        }

        return $any->id;
    }

    // ------------------------------------------------------------------ centros de custo

    /** @return list<array<string, mixed>> */
    public function listCostCenters(): array
    {
        $rows = CostCenter::query()->orderBy('name')->get();
        $usage = FinancialEntry::query()->whereNull('deletedAt')->whereNotNull('costCenterId')->groupBy('costCenterId')->select('costCenterId', Database::raw('count(*) as n'))->pluck('n', 'costCenterId');

        return $rows->map(static fn (CostCenter $c) => array_merge($c->toArray(), ['entriesCount' => (int) ($usage[$c->id] ?? 0)]))->values()->all();
    }

    public function createCostCenter(array $input): CostCenter
    {
        $c = CostCenter::query()->create(['tenantId' => Ctx::tenantId(), 'name' => $input['name'], 'status' => $input['status']]);
        $this->audit->log(['action' => 'financial.costCenter.create', 'entity' => 'CostCenter', 'entityId' => $c->id, 'after' => $c->toArray()]);

        return $c;
    }

    public function updateCostCenter(string $id, array $input): CostCenter
    {
        $c = CostCenter::query()->where('id', $id)->first();
        if (! $c) {
            throw Errors::notFound('Centro de custo não encontrado.');
        }
        $before = $c->toArray();
        $c->update(array_intersect_key($input, ['name' => true, 'status' => true]));
        $this->audit->log(['action' => 'financial.costCenter.update', 'entity' => 'CostCenter', 'entityId' => $id, 'before' => $before, 'after' => $c->toArray()]);

        return $c;
    }

    public function deleteCostCenter(string $id): void
    {
        $c = CostCenter::query()->where('id', $id)->first();
        if (! $c) {
            throw Errors::notFound('Centro de custo não encontrado.');
        }
        if ($what = self::blockingEntries('costCenterId', $id)) {
            throw Errors::conflict('COST_CENTER_IN_USE', "Este centro de custo possui $what e não pode ser excluído. Você pode desativá-lo.");
        }
        $before = $c->toArray();
        $c->delete();
        $this->audit->log(['action' => 'financial.costCenter.delete', 'entity' => 'CostCenter', 'entityId' => $id, 'before' => $before]);
    }
}
