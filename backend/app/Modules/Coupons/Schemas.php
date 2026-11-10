<?php

namespace App\Modules\Coupons;

use App\Core\Shared\Coupons;
use App\Core\Shared\Schemas\Common;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Cupons de desconto das assinaturas da plataforma (packages/shared/src/schemas/coupons.ts). */
final class Schemas
{
    private static function optText(int $max): Schema
    {
        return Z::string()->trim()->max($max, "Máximo de $max caracteres.")->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    private static function optDate(): Schema
    {
        return Z::string()->datetime(['offset' => true, 'message' => 'Data inválida.'])->optional()->nullable()
            ->or(Z::literal('')->transform(static fn () => null))->transform(static fn ($v) => $v ?? null);
    }

    public static function couponCode(): Schema
    {
        return Z::string()->trim()->toUpperCase()->regex(Coupons::COUPON_CODE_RE, 'Use de 3 a 30 letras, números, hífen ou sublinhado.');
    }

    private static function couponFields(): Schema
    {
        return Z::object([
            'code' => self::couponCode(),
            'description' => self::optText(200),
            'discountType' => Z::enum(Coupons::COUPON_DISCOUNT_TYPES, 'Selecione o tipo de desconto.'),
            'discountValue' => Z::coerceNumber('Informe o desconto.')->positive('Informe um desconto maior que zero.')->max(100000, 'Desconto acima do permitido.'),
            'validFrom' => self::optDate(),
            'validUntil' => self::optDate(),
            'maxRedemptions' => Z::coerceNumber()->int('Use um número inteiro.')->min(1, 'Informe ao menos 1 uso.')->max(1000000)->optional()->nullable()->transform(static fn ($v) => $v ?? null),
            'planCodes' => Z::array(Z::string()->min(1))->max(100)->default([]),
            'cycles' => Z::array(Z::enum(['MONTHLY', 'YEARLY']))->max(2)->default([]),
            'isActive' => Z::boolean()->default(true),
        ]);
    }

    public static function couponCreate(): Schema
    {
        return self::couponFields()->superRefine(static function ($v, $ctx) {
            if ($v['discountType'] === 'PERCENT' && $v['discountValue'] > Coupons::COUPON_MAX_PERCENT) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['discountValue'], 'message' => 'O percentual máximo é '.Coupons::COUPON_MAX_PERCENT.'%.']);
            }
            // Como `new Date()` no original: data inválida não compara (nem lança exceção).
            $from = Js::truthy($v['validFrom'] ?? null) ? Js::date($v['validFrom']) : null;
            $until = Js::truthy($v['validUntil'] ?? null) ? Js::date($v['validUntil']) : null;
            if ($from !== null && $until !== null && $until->lte($from)) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['validUntil'], 'message' => 'O fim da validade deve ser posterior ao início.']);
            }
        });
    }

    /** O código e o desconto ficam fixos depois do cadastro: uma alteração mudaria condições já divulgadas. */
    public static function couponUpdate(): Schema
    {
        return Common::partialObject(self::couponFields()->omit(['code', 'discountType', 'discountValue']));
    }
}
