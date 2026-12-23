<?php

namespace App\Modules\Financial;

use App\Core\Shared\Dates;
use App\Core\Shared\Schemas\Common;
use App\Core\Support\Js;
use App\Core\Validation\IssueCollector;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Contas, categorias, centros de custo, lançamentos, transferências e faturas (packages/shared/src/schemas/financial.ts). */
final class Schemas
{
    public const ENTRY_DIRECTIONS = ['IN', 'OUT'];

    public const ENTRY_IN_KINDS = ['STANDALONE', 'ADVANCE', 'HONORARY'];

    public const ENTRY_OUT_KINDS = ['STANDALONE', 'CLIENT_EXPENSE'];

    public const ENTRY_KIND_LABEL = ['STANDALONE' => 'Avulsa', 'ADVANCE' => 'Adiantamento de despesa', 'HONORARY' => 'Honorário', 'CLIENT_EXPENSE' => 'Despesa de cliente', 'TRANSFER' => 'Transferência'];

    public const ENTRY_IN_KIND_LABEL = ['STANDALONE' => 'Entrada avulsa', 'ADVANCE' => 'Adiantamento de despesa', 'HONORARY' => 'Honorário'];

    public const ENTRY_OUT_KIND_LABEL = ['STANDALONE' => 'Saída avulsa', 'CLIENT_EXPENSE' => 'Despesa de cliente'];

    public const ACCOUNT_KINDS = ['CHECKING', 'OTHER'];

    public const ACCOUNT_KIND_LABEL = ['CHECKING' => 'Conta corrente', 'OTHER' => 'Outros'];

    public const BILL_STATUS_LABEL = ['OPEN' => 'Em aberto', 'OVERDUE' => 'Vencida', 'PAID' => 'Paga', 'CANCELED' => 'Cancelada'];

    public const FIN_STATUS_LABEL = ['ACTIVE' => 'Ativo', 'INACTIVE' => 'Inativo'];

    private static function fId(): Schema
    {
        return Z::string()->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    private static function keep(mixed $v, IssueCollector $ctx): mixed
    {
        return $ctx->value === Z::undefined() ? Z::undefined() : (Js::truthy($v) ? $v : null);
    }

    private static function fKeep(): Schema
    {
        return Z::string()->nullable()->optional()->transform(self::keep(...));
    }

    private static function fKeepDate(): Schema
    {
        return Z::union([self::fDate(), Z::literal(''), Z::null()])->optional()->transform(self::keep(...));
    }

    private static function fReq(): Schema
    {
        return Z::string('Obrigatório')->min(1, 'Obrigatório');
    }

    /** Data com ano possível: "0026-12-10" é data válida, mas só nasce de erro de digitação. */
    private static function fDate(): Schema
    {
        return Common::isoDate()->refine(static fn ($v) => ! Dates::isValidISODate($v) || strcmp($v, '1900') >= 0, 'Data inválida');
    }

    private static function fOptDate(): Schema
    {
        return Z::union([self::fDate(), Z::literal(''), Z::null()])->optional()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    private static function fMoney(): Schema
    {
        return Z::union([Z::string(), Z::number()], 'Obrigatório')
            ->transform(static fn ($v) => is_string($v) ? Js::trim($v) : Js::toFixed($v, 2))
            // REV-014: no máximo 12 dígitos inteiros (colunas numeric(14,2)).
            ->refine(static fn ($v) => (bool) preg_match('/^\d{1,12}(\.\d{1,2})?$/D', (string) $v), 'Valor inválido');
    }

    private static function fPositive(): Schema
    {
        return self::fMoney()->refine(static fn ($v) => Js::number($v) > 0, 'Informe um valor maior que zero');
    }

    private static function fSignedMoney(): Schema
    {
        return Z::union([Z::string(), Z::number()])
            ->transform(static function ($v) {
                if (! is_string($v)) {
                    return Js::toFixed($v, 2);
                }
                $t = Js::trim($v);

                return $t !== '' ? $t : '0';
            })
            ->refine(static fn ($v) => (bool) preg_match('/^-?\d{1,12}(\.\d{1,2})?$/D', (string) $v), 'Valor inválido');
    }

    private static function fStr(int $max): Schema
    {
        return Z::string()->trim()->max($max, "Máximo de $max caracteres")->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    private static function fCsv(): Schema
    {
        return Z::union([Z::string(), Z::array(Z::string())])->optional()->transform(static function ($v) {
            if ($v === null) {
                return Z::undefined();
            }
            $out = [];
            foreach (is_array($v) ? $v : [$v] as $item) {
                foreach (explode(',', $item) as $part) {
                    $part = Js::trim($part);
                    if ($part !== '') {
                        $out[] = $part;
                    }
                }
            }

            return $out;
        });
    }

    private static function description(): Schema
    {
        return Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(500, 'Máximo de 500 caracteres');
    }

    public static function accountSchema(): Schema
    {
        return Z::object([
            'name' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(120, 'Máximo de 120 caracteres'),
            'kind' => Z::enum(self::ACCOUNT_KINDS)->default('CHECKING'),
            'isDefault' => Z::boolean()->optional()->default(false),
            'isActive' => Z::boolean()->optional()->default(true),
            'startDate' => self::fOptDate(),
            'openingBalance' => self::fSignedMoney()->optional()->default('0'),
            'bankCode' => self::fStr(60),
            'agency' => self::fStr(20),
            'accountNumber' => self::fStr(30),
            'managerContactId' => self::fId(),
        ]);
    }

    public static function categorySchema(): Schema
    {
        return Z::object([
            'name' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(120, 'Máximo de 120 caracteres'),
            'color' => Z::string()->trim()->regex('/^#[0-9a-fA-F]{6}$/D', 'Cor inválida')->default('#626E85'),
            'parentId' => self::fId(),
            'allowsEntries' => Z::boolean()->optional()->default(true),
            'status' => Z::enum(['ACTIVE', 'INACTIVE'])->optional()->default('ACTIVE'),
        ]);
    }

    public static function costCenterSchema(): Schema
    {
        return Z::object([
            'name' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(120, 'Máximo de 120 caracteres'),
            'status' => Z::enum(['ACTIVE', 'INACTIVE'])->optional()->default('ACTIVE'),
        ]);
    }

    /** @return array<string, Schema> */
    private static function entryBase(): array
    {
        return [
            'settled' => Z::boolean()->optional()->default(false),
            'dueDate' => self::fDate(),
            'settledAt' => self::fOptDate(),
            'counterpartId' => self::fReq(),
            'description' => self::description(),
            'value' => self::fPositive(),
            'documentNumber' => self::fStr(60),
            'categoryId' => self::fReq(),
            'costCenterId' => self::fId(),
            'accountId' => self::fReq(),
            'matterId' => self::fId(),
            'recurringMonthly' => Z::boolean()->optional()->default(false),
        ];
    }

    public static function entrySchema(): Schema
    {
        return Z::object(['direction' => Z::enum(self::ENTRY_DIRECTIONS), 'kind' => Z::string()->default('STANDALONE')] + self::entryBase())
            ->superRefine(static function ($v, IssueCollector $ctx) {
                $kinds = $v['direction'] === 'IN' ? self::ENTRY_IN_KINDS : self::ENTRY_OUT_KINDS;
                if (! in_array($v['kind'], $kinds, true)) {
                    $ctx->addIssue(['path' => ['kind'], 'message' => 'Tipo inválido']);
                }
            });
    }

    public static function entryUpdateSchema(): Schema
    {
        return Z::object([
            'kind' => Z::string()->optional(),
            'settled' => Z::boolean()->optional(),
            'dueDate' => self::fDate()->optional(),
            'settledAt' => self::fKeepDate(),
            'counterpartId' => self::fReq()->optional(),
            'description' => self::description()->optional(),
            'value' => self::fPositive()->optional(),
            'documentNumber' => self::fKeep(),
            'categoryId' => self::fReq()->optional(),
            'costCenterId' => self::fKeep(),
            'accountId' => self::fReq()->optional(),
            'matterId' => self::fKeep(),
            'scope' => Z::enum(['this', 'following'])->optional()->default('this'),
        ]);
    }

    public static function entryListQuery(): Schema
    {
        return Z::object([
            'limit' => Z::coerceNumber()->int()->min(1)->max(500)->default(100),
            'cursor' => Z::string()->optional(),
            'q' => Z::string()->optional(),
            'from' => Common::isoDate()->optional(),
            'to' => Common::isoDate()->optional(),
            'accountId' => self::fCsv(),
            'categoryId' => self::fCsv(),
            'costCenterId' => self::fCsv(),
            'direction' => Z::enum(self::ENTRY_DIRECTIONS)->optional(),
            'status' => Z::enum(['settled', 'pending', 'overdue'])->optional(),
            'counterpartId' => Z::string()->optional(),
            'matterId' => Z::string()->optional(),
        ]);
    }

    public static function settleSchema(): Schema
    {
        return Z::object(['date' => self::fDate(), 'accountId' => self::fId()]);
    }

    public static function deleteScopeQuery(): Schema
    {
        return Z::object(['scope' => Z::enum(['this', 'following'])->optional()->default('this')]);
    }

    public static function transferSchema(): Schema
    {
        return Z::object([
            'fromAccountId' => self::fReq(),
            'toAccountId' => self::fReq(),
            'date' => self::fDate(),
            'value' => self::fPositive(),
            'documentNumber' => self::fStr(60),
            'description' => self::description(),
            'responsibleId' => self::fReq(),
        ])->superRefine(static function ($v, IssueCollector $ctx) {
            if (Js::truthy($v['fromAccountId'] ?? null) && $v['fromAccountId'] === ($v['toAccountId'] ?? null)) {
                $ctx->addIssue(['path' => ['toAccountId'], 'message' => 'A conta de destino deve ser diferente da conta de origem']);
            }
        });
    }

    public static function cashFlowQuery(): Schema
    {
        return Z::object([
            'year' => Z::coerceNumber()->int()->min(2000)->max(2100)->optional(),
            'accountIds' => self::fCsv(),
            'costCenterIds' => self::fCsv(),
        ]);
    }

    public static function billCreateSchema(): Schema
    {
        return Z::object([
            'clientId' => self::fReq(),
            'honoraryIds' => Z::array(Z::string())->optional()->default([]),
            'expenseIds' => Z::array(Z::string())->optional()->default([]),
            'dueDate' => self::fDate(),
            'notes' => self::fStr(2000),
        ])->superRefine(static function ($v, IssueCollector $ctx) {
            if ($v['honoraryIds'] === [] && $v['expenseIds'] === []) {
                $ctx->addIssue(['path' => ['honoraryIds'], 'message' => 'Selecione ao menos um item para faturar']);
            }
        });
    }

    public static function billListQuery(): Schema
    {
        return Z::object([
            'month' => Z::string()->regex('/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/D', 'Mês inválido')->optional(),
            'status' => self::fCsv(),
            'clientId' => Z::string()->optional(),
            'q' => Z::string()->optional(),
        ]);
    }

    public static function markPaidSchema(): Schema
    {
        return Z::object(['date' => self::fDate(), 'accountId' => self::fId()]);
    }

    public static function billPdfQuery(): Schema
    {
        return Z::object(['layout' => Z::enum(['grouped', 'separated'])->default('grouped')]);
    }

    /** `previewSchema` do financial.controller.ts. */
    public static function previewSchema(): Schema
    {
        return Z::object([
            'clientId' => Z::string()->min(1, 'Obrigatório'),
            'honoraryIds' => Z::array(Z::string())->default([]),
            'expenseIds' => Z::array(Z::string())->default([]),
        ]);
    }

    /** Parâmetro `:index` do download de anexo do lançamento. */
    public static function attachmentIndex(): Schema
    {
        return Z::coerceNumber()->int()->min(0);
    }
}
