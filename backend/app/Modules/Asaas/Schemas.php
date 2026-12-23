<?php

namespace App\Modules\Asaas;

use App\Core\Errors\Errors;
use App\Core\Shared\Schemas\Common;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Schemas e rótulos das cobranças do escritório (packages/shared/src/schemas/subscription.ts, parte A2). */
final class Schemas
{
    public const CHARGE_PROVIDERS = ['ASAAS', 'EFI'];

    /** Ordenações da listagem de cobranças; `created` é a data de emissão (carnês e parcelamentos pela primeira parcela). */
    public const CHARGE_LIST_SORTS = ['name', 'value', 'description', 'billingType', 'dueDate', 'created'];

    public const CHARGE_PROVIDER_LABEL = ['ASAAS' => 'Asaas', 'EFI' => 'Efí Bank'];

    /** A Efí aceita até 0,33% ao dia (EfiStatus::efiDailyInterest). */
    public const EFI_MAX_INTEREST_PCT = 9.9;

    public const ASAAS_ENVIRONMENTS = ['SANDBOX', 'PRODUCTION', 'SIMULATED'];

    public const CHARGE_BILLING_TYPES = ['UNDEFINED', 'BOLETO', 'CREDIT_CARD', 'PIX', 'CARNET'];

    public const CHARGE_BILLING_TYPE_LABEL = [
        'UNDEFINED' => 'Pergunte ao cliente', 'BOLETO' => 'Boleto Bancário', 'CREDIT_CARD' => 'Cartão de crédito', 'PIX' => 'Pix',
        'CARNET' => 'Carnê', 'DEBIT_CARD' => 'Cartão de débito', 'TRANSFER' => 'Transferência', 'DEPOSIT' => 'Depósito',
    ];

    public const CHARGE_GROUPS = ['RECEIVED', 'CONFIRMED', 'PENDING', 'OVERDUE'];

    public const CHARGE_STATUS_LABEL = [
        'PENDING' => 'Aguardando pagamento', 'AWAITING_RISK_ANALYSIS' => 'Pagamento em análise', 'RECEIVED' => 'Recebida',
        'RECEIVED_IN_CASH' => 'Recebida em dinheiro', 'CONFIRMED' => 'Confirmada', 'OVERDUE' => 'Vencida', 'REFUNDED' => 'Estornada',
        'REFUND_REQUESTED' => 'Estorno solicitado', 'REFUND_IN_PROGRESS' => 'Estorno em processamento',
        'CHARGEBACK_REQUESTED' => 'Chargeback recebido', 'CHARGEBACK_DISPUTE' => 'Em disputa de chargeback',
        'AWAITING_CHARGEBACK_REVERSAL' => 'Aguardando repasse da disputa', 'DUNNING_REQUESTED' => 'Em negativação', 'DUNNING_RECEIVED' => 'Recuperada',
        // Cancelada sai das listas; a que resta nesta situação passou do prazo de pagamento sem ninguém cancelar.
        'CANCELED' => 'Expirada',
    ];

    public const CHARGE_SOURCES = ['ORVYA', 'PROVIDER'];

    public const CARNET_STATUS_LABEL = ['UP_TO_DATE' => 'Em dia', 'OVERDUE' => 'Atrasado', 'PAID' => 'Finalizado', 'CANCELED' => 'Cancelado'];

    private static function optText(int $max): Schema
    {
        return Z::string()->trim()->max($max)->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    /** `z.enum(...).or(z.literal('').transform(() => undefined)).optional()`. */
    private static function enumOrBlank(array $values): Schema
    {
        return Z::enum($values)->or(Z::literal('')->transform(static fn () => Z::undefined()))->optional();
    }

    private static function hasNoWhitespace(mixed $v): bool
    {
        return ! is_string($v) || ! preg_match('/\s/u', $v);
    }

    private static function efiCredential(string $label): Schema
    {
        return Z::string()->trim()->max(300, "$label muito longo.")
            ->refine(self::hasNoWhitespace(...), "$label não pode conter espaços.")->optional()->nullable();
    }

    public static function asaasConnect(): Schema
    {
        return Z::object([
            'environment' => Z::enum(self::ASAAS_ENVIRONMENTS),
            'apiKey' => Z::string()->trim()->max(300, 'Chave muito longa.')
                ->refine(self::hasNoWhitespace(...), 'A chave não pode conter espaços.')->optional()->nullable(),
        ])->superRefine(static function ($v, $ctx) {
            if ($v['environment'] !== 'SIMULATED' && ! Js::truthy($v['apiKey'] ?? null)) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['apiKey'], 'message' => 'Informe a chave de API.']);
            }
        });
    }

    public static function efiConnect(): Schema
    {
        return Z::object([
            'provider' => Z::literal('EFI'),
            'environment' => Z::enum(self::ASAAS_ENVIRONMENTS),
            'clientId' => self::efiCredential('Client_Id'),
            'clientSecret' => self::efiCredential('Client_Secret'),
        ])->superRefine(static function ($v, $ctx) {
            if ($v['environment'] === 'SIMULATED') {
                return;
            }
            if (! Js::truthy($v['clientId'] ?? null)) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['clientId'], 'message' => 'Informe o Client_Id.']);
            }
            if (! Js::truthy($v['clientSecret'] ?? null)) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['clientSecret'], 'message' => 'Informe o Client_Secret.']);
            }
        });
    }

    /** Credenciamento do provedor de cobrança da conta; sem `provider`, Asaas (contrato anterior). */
    public static function chargeConnect(): Schema
    {
        return Z::preprocess(
            static fn ($v) => is_array($v) && ! array_key_exists('provider', $v) ? array_merge($v, ['provider' => 'ASAAS']) : $v,
            Z::discriminatedUnion('provider', [self::asaasConnect()->extend(['provider' => Z::literal('ASAAS')]), self::efiConnect()]),
        );
    }

    public static function requireEfiInterest(mixed $monthlyPct): void
    {
        if (Js::number($monthlyPct ?? 0) > self::EFI_MAX_INTEREST_PCT) {
            throw Errors::field('interestPct', 'Máximo de 9,9% ao mês nas cobranças da Efí.');
        }
    }

    public static function chargeAccountSettings(): Schema
    {
        return Z::object([
            'finePct' => Z::coerceNumber()->min(0, 'Mínimo 0')->max(10, 'Máximo 10')->default(2),
            'interestPct' => Z::coerceNumber()->min(0, 'Mínimo 0')->max(10, 'Máximo 10')->default(1),
            'discount' => Z::object([
                'value' => Z::coerceNumber()->min(0, 'Mínimo 0'),
                'type' => Z::enum(['FIXED', 'PERCENTAGE'])->default('PERCENTAGE'),
                'dueDateLimitDays' => Z::coerceNumber()->int('Informe um número inteiro.')->min(0, 'Mínimo 0')->max(60, 'Máximo 60')->default(0),
            ])->superRefine(static function ($v, $ctx) {
                if ($v['type'] === 'PERCENTAGE' && $v['value'] >= 100) {
                    $ctx->addIssue(['code' => 'custom', 'path' => ['value'], 'message' => 'O desconto deve ser menor que 100%.']);
                }
            })->nullable()->optional(),
            'instructions' => self::optText(500),
            'notifyPayer' => Z::boolean()->default(false),
            'registerFees' => Z::boolean()->default(true),
            'daysToWriteOff' => Z::coerceNumber()->int('Informe um número inteiro.')->min(0, 'Mínimo 0')->max(120, 'Máximo 120')->nullable()->optional(),
        ]);
    }

    /** `connectBody` de tenant-asaas.controller.ts. */
    public static function connectBody(): Schema
    {
        return Z::intersection(self::chargeConnect(), Z::object(['settings' => Common::partialObject(self::chargeAccountSettings())->nullable()->optional()]));
    }

    public static function charge(): Schema
    {
        return Z::object([
            'billingType' => Z::enum(['BOLETO', 'PIX', 'UNDEFINED'])->default('BOLETO'),
            'dueDate' => Common::optIsoDate(),
            // Aceito para os aplicativos antigos, sem efeito: quem avisa o cliente é a preferência "notifyPayer" da conta.
            'notifyClient' => Z::boolean()->optional(),
        ]);
    }

    public static function simulatePayment(): Schema
    {
        return Z::object(['event' => Z::enum(['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED', 'PAYMENT_OVERDUE', 'PAYMENT_REFUNDED'])->default('PAYMENT_RECEIVED')]);
    }

    private static function chargePct(): Schema
    {
        return Z::coerceNumber('Valor inválido')->min(0, 'Mínimo 0')->max(100, 'Máximo 100');
    }

    private static function chargeAdjust(): Schema
    {
        return Z::object(['type' => Z::enum(['PERCENTAGE', 'FIXED'])->default('PERCENTAGE'), 'value' => Z::coerceNumber('Valor inválido')->min(0, 'Mínimo 0')]);
    }

    /** @return array<string, Schema> */
    private static function chargeFields(): array
    {
        return [
            'accountId' => Z::string('Selecione a conta.')->min(1, 'Selecione a conta.'),
            'billingType' => Z::enum(self::CHARGE_BILLING_TYPES, 'Selecione a forma de pagamento.'),
            'value' => Common::money()->refine(static fn ($v) => Js::number($v) >= 5, 'Valor mínimo de R$ 5,00.'),
            'dueDate' => Common::isoDate(),
            'interestPct' => self::chargePct()->default(0),
            'fine' => self::chargeAdjust()->default(['type' => 'PERCENTAGE', 'value' => 0]),
            'discount' => self::chargeAdjust()->extend(['dueDateLimitDays' => Z::coerceNumber()->int()->min(0)->max(60)->default(0)])->default(['type' => 'PERCENTAGE', 'value' => 0, 'dueDateLimitDays' => 0]),
            'description' => self::optText(500),
            'postalService' => Z::boolean()->default(false),
        ];
    }

    private static function checkAdjustments(array $v, mixed $ctx): void
    {
        // fdiv: como no JS, divisão por zero (installmentCount inválido) não interrompe a validação.
        $parcel = fdiv(Js::number($v['value']), $v['installmentCount'] ?? 1);
        if ($v['fine']['type'] === 'PERCENTAGE' && $v['fine']['value'] > 100) {
            $ctx->addIssue(['code' => 'custom', 'path' => ['fine', 'value'], 'message' => 'Máximo 100%']);
        }
        if ($v['fine']['type'] === 'FIXED' && $v['fine']['value'] >= $parcel) {
            $ctx->addIssue(['code' => 'custom', 'path' => ['fine', 'value'], 'message' => 'A multa deve ser menor que o valor da parcela.']);
        }
        if ($v['discount']['type'] === 'PERCENTAGE' && $v['discount']['value'] >= 100) {
            $ctx->addIssue(['code' => 'custom', 'path' => ['discount', 'value'], 'message' => 'O desconto deve ser menor que 100%.']);
        }
        if ($v['discount']['type'] === 'FIXED' && $v['discount']['value'] >= $parcel) {
            $ctx->addIssue(['code' => 'custom', 'path' => ['discount', 'value'], 'message' => 'O desconto deve ser menor que o valor da parcela.']);
        }
    }

    public static function tenantCharge(): Schema
    {
        return Z::object(array_merge(self::chargeFields(), [
            'contactId' => Z::string('Selecione o cliente.')->min(1, 'Selecione o cliente.'),
            'installmentCount' => Z::coerceNumber()->int()->min(1, 'Mínimo 1')->max(12, 'Máximo 12 parcelas')->default(1),
        ]))->superRefine(static function ($v, $ctx) {
            self::checkAdjustments($v, $ctx);
            if ($v['installmentCount'] > 1 && fdiv(Js::number($v['value']), $v['installmentCount']) < 5) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['installmentCount'], 'message' => 'Cada parcela deve ser de no mínimo R$ 5,00.']);
            }
        });
    }

    public static function tenantChargeUpdate(): Schema
    {
        return Z::object(self::chargeFields())->superRefine(static fn ($v, $ctx) => self::checkAdjustments($v, $ctx));
    }

    /** @return array<string, Schema> */
    private static function chargeQueryBase(): array
    {
        return [
            'accountId' => Z::string()->min(1, 'Selecione a conta.'),
            'from' => Common::optIsoDate(),
            'to' => Common::optIsoDate(),
            'billingType' => self::enumOrBlank(self::CHARGE_BILLING_TYPES),
            'fresh' => Z::union([Z::boolean(), Z::enum(['true', 'false', '1', '0'])])->optional()->transform(static fn ($v) => $v === true || $v === 'true' || $v === '1'),
            'source' => self::enumOrBlank(self::CHARGE_SOURCES),
        ];
    }

    public static function chargeSummaryQuery(): Schema
    {
        return Z::object(self::chargeQueryBase());
    }

    public static function chargeListQuery(): Schema
    {
        return Z::object(array_merge(self::chargeQueryBase(), [
            'status' => self::enumOrBlank([...self::CHARGE_GROUPS, 'OTHER']),
            'q' => self::optText(120),
            'sort' => Z::enum(self::CHARGE_LIST_SORTS)->default('dueDate'),
            'dir' => Z::enum(['asc', 'desc'])->default('desc'),
            'page' => Z::coerceNumber()->int()->min(1)->default(1),
            'pageSize' => Z::coerceNumber()->int()->min(1)->max(100)->default(20),
            // Aba "Meus" das visões: cobranças dos lançamentos que quem consulta emitiu.
            'mine' => Z::union([Z::boolean(), Z::string()])->optional()->transform(static fn ($v) => $v === null ? Z::undefined() : ($v === true || $v === 'true' || $v === '1')),
        ]));
    }

    public static function chargeIds(): Schema
    {
        return Z::object([
            'accountId' => Z::string()->min(1),
            'ids' => Z::array(Z::string()->min(1))->min(1, 'Selecione ao menos uma cobrança.')->max(50, 'Selecione no máximo 50 cobranças.'),
        ]);
    }

    public static function chargeBoletosQuery(): Schema
    {
        return Z::object([
            'accountId' => Z::string()->min(1),
            'ids' => Z::string()
                ->transform(static fn ($v) => array_values(array_unique(array_values(array_filter(array_map(Js::trim(...), explode(',', (string) $v)), static fn ($s) => $s !== '')))))
                ->refine(static fn ($v) => count($v) > 0 && count($v) <= 50, 'Selecione de 1 a 50 cobranças.'),
        ]);
    }

    public static function chargeNote(): Schema
    {
        return Z::object([
            'accountId' => Z::string()->min(1),
            'description' => Z::string('Escreva a anotação.')->trim()->min(1, 'Escreva a anotação.')->max(255, 'Máximo 255 caracteres'),
        ]);
    }

    public static function chargeResend(): Schema
    {
        return Z::object([
            'accountId' => Z::string()->min(1),
            'email' => Z::string('Informe o e-mail.')->trim()->email('E-mail inválido.')->max(200),
        ]);
    }

    public static function chargeLink(): Schema
    {
        return Z::object([
            'accountId' => Z::string()->min(1),
            'entryId' => Z::string('Selecione o lançamento.')->min(1, 'Selecione o lançamento.'),
        ]);
    }

    /** Vínculo da cobrança (ou do carnê, `carnet:<id>`) com um contato do Orvya. */
    public static function chargeContact(): Schema
    {
        return Z::object([
            'accountId' => Z::string()->min(1),
            'contactId' => Z::string('Selecione o contato.')->min(1, 'Selecione o contato.'),
        ]);
    }

    public static function chargeDueDate(): Schema
    {
        return Z::object(['accountId' => Z::string()->min(1), 'dueDate' => Common::isoDate()]);
    }

    public static function chargeInvoice(): Schema
    {
        return Z::object([
            'accountId' => Z::string()->min(1),
            'serviceDescription' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(2000, 'Máximo 2000 caracteres'),
            'observations' => Z::string()->trim()->max(1000, 'Máximo 1000 caracteres')->optional()->nullable()->transform(static fn ($v) => $v ?? ''),
            'value' => Common::money()->refine(static fn ($v) => Js::number($v) > 0, 'Informe um valor maior que zero'),
            'deductions' => Common::money()->default('0.00'),
            'effectiveDate' => Common::isoDate(),
            'municipalServiceId' => self::optText(60),
            'municipalServiceCode' => self::optText(60),
            'municipalServiceName' => Z::string('Selecione o serviço municipal.')->trim()->min(1, 'Selecione o serviço municipal.')->max(500),
            'taxes' => Z::object([
                'retainIss' => Z::boolean()->default(false),
                'iss' => self::chargePct()->default(0),
                'pis' => self::chargePct()->default(0),
                'cofins' => self::chargePct()->default(0),
                'csll' => self::chargePct()->default(0),
                'inss' => self::chargePct()->default(0),
                'ir' => self::chargePct()->default(0),
            ]),
        ]);
    }

    public static function accountQuery(): Schema
    {
        return Z::object(['accountId' => Z::string()->min(1, 'Selecione a conta.')]);
    }

    public static function servicesQuery(): Schema
    {
        return self::accountQuery()->extend(['q' => Z::string()->trim()->max(120)->optional()->default('')]);
    }
}
