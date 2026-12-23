<?php

namespace App\Modules\Billing;

use App\Core\Shared\Dates;
use App\Core\Shared\Schemas\Common;
use App\Core\Support\Js;
use App\Core\Validation\IssueCollector;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação de honorários e despesas (packages/shared/src/schemas/billing.ts). */
final class Schemas
{
    public const HONORARY_KINDS = ['FIXED', 'SUCCESS_PERCENTAGE'];

    public const HONORARY_KIND_LABEL = ['FIXED' => 'Honorário', 'SUCCESS_PERCENTAGE' => 'Honorário com % no êxito'];

    public const HONORARY_STATUS_LABEL = ['TO_BILL' => 'A faturar', 'BILLED' => 'Faturado', 'RECEIVED' => 'Recebido', 'PENDING_SUCCESS' => 'Aguardando êxito'];

    public const EXPENSE_KINDS = ['CLIENT_EXPENSE', 'ADVANCE'];

    public const EXPENSE_KIND_LABEL = ['CLIENT_EXPENSE' => 'Despesa', 'ADVANCE' => 'Adiantamento'];

    public const EXPENSE_STATUS_LABEL = ['TO_REIMBURSE' => 'A reembolsar', 'BILLED' => 'Faturada', 'REIMBURSED' => 'Reembolsada', 'ADVANCED' => 'Adiantado'];

    private static function bId(): Schema
    {
        return Z::string()->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    private static function bKeep(): Schema
    {
        return Z::string()->nullable()->optional()
            ->transform(static fn ($v, IssueCollector $ctx) => $ctx->value === Z::undefined() ? Z::undefined() : (Js::truthy($v) ? $v : null));
    }

    private static function bReq(): Schema
    {
        return Z::string('Obrigatório')->min(1, 'Obrigatório');
    }

    private static function bDate(): Schema
    {
        // Ano digitado pela metade ("0026") é uma data que existe, mas não a que a pessoa quis; a mal formada já foi recusada.
        return Common::isoDate()->refine(static fn ($v) => ! Dates::isValidISODate($v) || strcmp((string) $v, '1900') >= 0, 'Data inválida');
    }

    private static function bMoney(): Schema
    {
        return Z::union([Z::string(), Z::number()], 'Obrigatório')
            ->transform(static fn ($v) => is_string($v) ? Js::trim($v) : Js::toFixed($v, 2))
            // REV-014: no máximo 12 dígitos inteiros (colunas numeric(14,2)).
            ->refine(static fn ($v) => (bool) preg_match('/^\d{1,12}(\.\d{1,2})?$/D', (string) $v), 'Valor inválido')
            ->refine(static fn ($v) => Js::number($v) > 0, 'Informe um valor maior que zero');
    }

    private static function bDesc(int $max = 1000): Schema
    {
        return Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max($max, "Máximo de $max caracteres");
    }

    private static function bCsv(): Schema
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

    /** Vínculos comuns dos itens de faturamento. @return array<string, Schema> */
    private static function billingLinks(): array
    {
        return ['matterId' => self::bId(), 'consultationId' => self::bId(), 'clientId' => self::bReq(), 'responsibleId' => self::bReq()];
    }

    public static function honoraryRowSchema(): Schema
    {
        return Z::object([
            'dueDate' => self::bDate(),
            'value' => self::bMoney(),
            'description' => self::bDesc(),
            'recurringMonthly' => Z::boolean()->optional()->default(false),
        ]);
    }

    public static function honoraryCreateSchema(): Schema
    {
        return Z::object([
            'kind' => Z::enum(self::HONORARY_KINDS)->default('FIXED'),
            'items' => Z::array(self::honoraryRowSchema())->max(60, 'Máximo de 60 linhas')->optional()->default([]),
            'successPct' => Z::coerceNumber('Obrigatório')->gt(0, 'Informe o percentual')->max(100, 'Percentual inválido')->optional()->nullable(),
            'alertOnClose' => Z::boolean()->optional()->default(false),
            'description' => Z::string()->trim()->max(1000, 'Máximo de 1000 caracteres')->optional()->nullable(),
        ] + self::billingLinks())->superRefine(static function ($v, IssueCollector $ctx) {
            if (! Js::truthy($v['matterId'] ?? null) && ! Js::truthy($v['consultationId'] ?? null)) {
                $ctx->addIssue(['path' => ['matterId'], 'message' => 'Obrigatório']);
            }
            if ($v['kind'] === 'FIXED' && count($v['items']) === 0) {
                $ctx->addIssue(['path' => ['items'], 'message' => 'Adicione ao menos uma linha']);
            }
            if ($v['kind'] === 'SUCCESS_PERCENTAGE') {
                if (! Js::truthy($v['successPct'] ?? null)) {
                    $ctx->addIssue(['path' => ['successPct'], 'message' => 'Obrigatório']);
                }
                if (! Js::truthy($v['description'] ?? null)) {
                    $ctx->addIssue(['path' => ['description'], 'message' => 'Obrigatório']);
                }
            }
        });
    }

    public static function honoraryUpdateSchema(): Schema
    {
        return Z::object([
            'dueDate' => self::bDate()->optional()->nullable(),
            'value' => self::bMoney()->optional()->nullable(),
            'description' => self::bDesc()->optional(),
            'successPct' => Z::coerceNumber('Percentual inválido')->gt(0, 'Informe o percentual')->max(100, 'Percentual inválido')->optional()->nullable(),
            'alertOnClose' => Z::boolean()->optional(),
            'recurringMonthly' => Z::boolean()->optional(),
            'matterId' => self::bKeep(),
            'consultationId' => self::bKeep(),
            'clientId' => self::bReq()->optional(),
            'responsibleId' => self::bReq()->optional(),
        ]);
    }

    public static function expenseRowSchema(): Schema
    {
        return Z::object(['date' => self::bDate(), 'value' => self::bMoney(), 'description' => self::bDesc()]);
    }

    public static function expenseCreateSchema(): Schema
    {
        return Z::object([
            'kind' => Z::enum(self::EXPENSE_KINDS)->default('CLIENT_EXPENSE'),
            'items' => Z::array(self::expenseRowSchema())->min(1, 'Adicione ao menos uma linha')->max(60, 'Máximo de 60 linhas'),
        ] + self::billingLinks());
    }

    public static function expenseUpdateSchema(): Schema
    {
        return Z::object([
            'kind' => Z::enum(self::EXPENSE_KINDS)->optional(),
            'date' => self::bDate()->optional(),
            'value' => self::bMoney()->optional(),
            'description' => self::bDesc()->optional(),
            'matterId' => self::bKeep(),
            'consultationId' => self::bKeep(),
            'clientId' => self::bReq()->optional(),
            'responsibleId' => self::bReq()->optional(),
        ]);
    }

    public static function billingListQuery(): Schema
    {
        return Z::object([
            'limit' => Z::coerceNumber()->int()->min(1)->max(200)->default(50),
            'cursor' => Z::string()->optional(),
            'q' => Z::string()->optional(),
            'clientId' => Z::string()->optional(),
            'matterId' => Z::string()->optional(),
            'consultationId' => Z::string()->optional(),
            'responsibleId' => Z::string()->optional(),
            'status' => self::bCsv(),
            'kind' => Z::string()->optional(),
            'from' => Common::isoDate()->optional(),
            'to' => Common::isoDate()->optional(),
        ]);
    }

    public static function billingSummaryQuery(): Schema
    {
        return Z::object([
            'clientId' => Z::string()->optional(),
            'matterId' => Z::string()->optional(),
            'consultationId' => Z::string()->optional(),
        ]);
    }
}
