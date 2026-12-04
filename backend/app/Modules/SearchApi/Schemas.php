<?php

namespace App\Modules\SearchApi;

use App\Core\Shared\Validators;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/**
 * Painel API Buscas (packages/shared/src/schemas/search-api.ts). `publicCourtSettingsSchema`, `captchaSettingsSchema` e
 * `courtAccountSchema` de engine/server/publicCourts são apelidos dos schemas compartilhados.
 */
final class Schemas
{
    public static function source(): Schema
    {
        return Z::enum(['JUSBR', 'DJEN', 'CNJ_DAILY_LIST']);
    }

    public static function period(): Schema
    {
        return Z::enum(['24h', '7d', '30d', 'all'])->default('7d');
    }

    public static function query(): Schema
    {
        return Z::object([
            'period' => self::period(),
            'page' => Z::coerceNumber()->int()->min(1)->max(100000)->default(1),
            'pageSize' => Z::coerceNumber()->int()->min(1)->max(100)->default(30),
        ]);
    }

    public static function test(): Schema
    {
        return Z::object(['grade' => Z::enum(['G1', 'G2', 'TR', 'SUP'])->optional()])->strict();
    }

    public static function sourceUpdate(): Schema
    {
        return Z::object([
            'enabled' => Z::boolean()->optional(),
            'authMethod' => Z::enum(['PASSWORD', 'CERTIFICATE'])->optional(),
            'cpf' => self::cpfField(),
            'password' => Z::string()->max(200)->optional(),
            'totpSecret' => self::totpField(),
            'certificate' => Z::string()->max(1400000)->optional(),
            'certificatePassword' => Z::string()->max(200)->optional(),
            // Conexão 2 do JUS.BR: as mesmas opções de entrada da 1, numa conta de outro titular.
            'authMethod2' => Z::enum(['PASSWORD', 'CERTIFICATE'])->optional(),
            'cpf2' => self::cpfField(),
            'password2' => Z::string()->max(200)->optional(),
            'totpSecret2' => self::totpField(),
            'certificate2' => Z::string()->max(1400000)->optional(),
            'certificatePassword2' => Z::string()->max(200)->optional(),
            'removeAccount2' => Z::boolean()->optional(),
            'dailyQuotaOffice' => Z::coerceNumber()->int()->min(0)->max(100000)->optional(),
            'dailyQuotaGlobal' => Z::coerceNumber()->int()->min(0)->max(1000000)->optional(),
            'weeklyOabRerun' => Z::enum(['ON', 'OFF'])->optional(),
            'pace' => Z::enum(['FIXED', 'ADAPTIVE'])->optional(),
            'sessionLanes' => Z::coerceNumber()->int()->min(1)->max(4)->optional(),
            'extraHosts' => Z::array(Z::string()->trim()->toLowerCase()->max(253)->regex('/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/D'))->max(20)->optional(),
        ])->strict();
    }

    private static function cpfField(): Schema
    {
        return Z::string()->trim()->transform(static fn ($v) => Validators::onlyDigits($v))
            ->refine(static fn ($v) => $v === '' || Validators::isValidCpf($v), 'CPF inválido.')->optional();
    }

    private static function totpField(): Schema
    {
        return Z::string()->trim()->max(500)
            ->transform(static fn ($v) => strtoupper((string) preg_replace('/[\s-]/', '', $v)))
            ->refine(static fn ($v) => $v === '' || preg_match('/^[A-Z2-7]{16,128}=*$/D', $v) === 1, 'Chave TOTP inválida.')->optional();
    }

    private static function blankToUndefined(Schema $inner): Schema
    {
        return Z::preprocess(static fn ($v) => $v === '' || $v === null ? Z::undefined() : $v, $inner);
    }

    private static function optionalInteger(int $min, int $max): Schema
    {
        return self::blankToUndefined(Z::coerceNumber()->int()->min($min)->max($max)->optional());
    }

    private static function optionalUsd(): Schema
    {
        return self::blankToUndefined(Z::coerceNumber()->min(0)->max(10000)->optional());
    }

    public static function publicCourtSettingsSchema(): Schema
    {
        // No Z, o preprocess de um campo recebe null quando ele está ausente, e aqui ausente é diferente de null.
        return Z::preprocess(static fn ($v) => is_array($v) && ($v['captchaDailyBudgetUsd'] ?? null) === '' ? ['captchaDailyBudgetUsd' => null] + $v : $v, Z::object([
            'enabled' => Z::boolean()->optional(),
            'captchaAuto' => Z::boolean()->optional(),
            'captchaTermsAccepted' => Z::boolean()->optional(),
            'captchaDailyBudgetUsd' => Z::coerceNumber()->min(0)->max(1000)->nullable()->optional(),
            'dailyLimit' => self::optionalInteger(0, 100000),
            'intervalSeconds' => self::optionalInteger(2, 600),
            'concurrency' => self::optionalInteger(1, 4),
            'maxMovementPages' => self::optionalInteger(1, 200),
            'captchaTokenReuse' => Z::boolean()->optional(),
            'appellate' => Z::boolean()->optional(),
            'captchaTokenMaxUses' => self::optionalInteger(1, 200),
            'jusbrOnly' => Z::boolean()->optional(),
            'testNumber' => Z::string()->trim()->max(40)->transform(static fn ($v) => Validators::onlyDigits($v))
                ->refine(static fn ($v) => $v === '' || Validators::isValidCnj($v), 'Número CNJ inválido.')->optional(),
        ])->strict());
    }

    /** Configuração única dos TRTs (searchApiTrtUpdateSchema). */
    public static function trtSettingsSchema(): Schema
    {
        return Z::object([
            'enabled' => Z::boolean()->optional(),
            'useAccount' => Z::boolean()->optional(),
            'captchaAuto' => Z::boolean()->optional(),
            'captchaTermsAccepted' => Z::boolean()->optional(),
            'captchaTokenReuse' => Z::boolean()->optional(),
            'captchaTokenMaxUses' => self::optionalInteger(1, 200),
            'dailyLimit' => self::optionalInteger(0, 100000),
            'intervalSeconds' => self::optionalInteger(2, 600),
            'concurrency' => self::optionalInteger(1, 4),
            'appellate' => Z::boolean()->optional(),
        ])->strict();
    }

    public static function captchaSettingsSchema(): Schema
    {
        return Z::object([
            'enabled' => Z::boolean()->optional(),
            'dailyBudgetUsd' => self::optionalUsd(),
            'monthlyBudgetUsd' => self::optionalUsd(),
            'enrichmentShare' => self::blankToUndefined(Z::coerceNumber()->min(0)->max(1)->optional()),
            'lowBalanceUsd' => self::optionalUsd(),
            'apiKey' => Z::string()->trim()->max(100)
                ->refine(static fn ($v) => $v === '' || preg_match('/^[A-Za-z0-9]{16,64}$/D', $v) === 1, 'Chave em formato inválido.')->optional(),
        ])->strict();
    }

    public static function courtAccountSchema(): Schema
    {
        return Z::object([
            'useAccount' => Z::boolean(),
            'username' => Z::string()->trim()->max(60)->optional(),
            'password' => Z::string()->max(200)->optional(),
            'totpSecret' => Z::string()->max(500)->optional(),
        ])->strict();
    }

    public static function monitoringQuota(): Schema
    {
        $count = static fn () => Z::number()->int()->min(0);

        return Z::object(['limit' => $count(), 'active' => $count(), 'suspended' => $count(), 'available' => $count()]);
    }
}
