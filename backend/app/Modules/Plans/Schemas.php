<?php

namespace App\Modules\Plans;

use App\Core\Shared\Schemas\Common;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Planos e add-ons no Super Admin (packages/shared/src/schemas/superadmin.ts, bloco de planos). */
final class Schemas
{
    private const CODE_RE = '/^[A-Z0-9_]{2,32}$/D';

    private const CODE_MESSAGE = 'Use 2 a 32 caracteres: A–Z, 0–9 e _.';

    private static function optText(int $max): Schema
    {
        return Z::string()->trim()->max($max, "Máximo de $max caracteres.")->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    public static function planPrice(): Schema
    {
        return Z::object([
            'cycle' => Z::enum(['MONTHLY', 'YEARLY']),
            'value' => Common::money(),
            'promoValue' => Common::money()->optional()->nullable(),
            'promoEndsAt' => Z::isoDatetime(['offset' => true])->optional()->nullable(),
        ]);
    }

    public static function planAddon(): Schema
    {
        return Z::object([
            'type' => Z::enum(['WHATSAPP_INTEGRATION', 'EXTRA_USER', 'EXTRA_STORAGE']),
            'included' => Z::coerceNumber()->int()->min(0),
            'maxQuantity' => Z::coerceNumber()->int()->min(0),
            'unitPrice' => Common::money(),
        ]);
    }

    public static function planInput(): Schema
    {
        return Z::object([
            'code' => Z::string()->trim()->regex(self::CODE_RE, self::CODE_MESSAGE)->optional(),
            'name' => Z::string()->trim()->min(2, 'Informe o nome.')->max(60),
            'description' => self::optText(500),
            'audience' => self::optText(120),
            'highlightTag' => self::optText(40),
            'isPublic' => Z::boolean()->default(true),
            'isActive' => Z::boolean()->default(true),
            'trialDays' => Z::coerceNumber()->int()->min(0)->max(365)->default(10),
            'maxSignatureSends' => Z::coerceNumber()->int()->min(-1)->default(-1),
            'maxUsers' => Z::coerceNumber()->int()->min(1, 'Mínimo 1.'),
            'storageGb' => Z::coerceNumber()->min(0.1, 'Mínimo 0,1 GB.'),
            'monitoredLawsuits' => Z::coerceNumber()->int()->min(0),
            'publicationNames' => Z::coerceNumber()->int()->min(0),
            'whatsappEnabled' => Z::boolean()->default(false),
            'features' => Z::record(Z::string(), Z::boolean())->default([]),
            'prices' => Z::array(self::planPrice())->min(1, 'Informe ao menos um preço.'),
            'addons' => Z::array(self::planAddon())->default([]),
        ]);
    }

    public static function planUpdate(): Schema
    {
        return Common::partialObject(self::planInput())->extend(['applyPriceToExisting' => Z::boolean()->optional()]);
    }

    public static function planDuplicate(): Schema
    {
        return Z::object([
            'code' => Z::string()->trim()->regex(self::CODE_RE, self::CODE_MESSAGE)->optional(),
            'name' => Z::string()->trim()->min(2)->max(60),
        ]);
    }

    public static function planReorder(): Schema
    {
        return Z::object(['ids' => Z::array(Z::string())->min(1)]);
    }

    /** Corpo de `reprice-preview` (schema declarado no controller original). */
    public static function repricePreview(): Schema
    {
        return Z::object(['prices' => Z::array(self::planPrice())->min(1)]);
    }
}
