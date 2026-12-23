<?php

namespace App\Core\Shared\Schemas;

use App\Core\Shared\Dates;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Helpers de validação reutilizados pelos módulos (packages/shared/src/schemas/common.ts). */
final class Common
{
    /** Campos ausentes em PATCH não recebem defaults de criação. */
    public static function partialObject(Schema $schema): Schema
    {
        $shape = [];
        foreach ($schema->shape() as $key => $field) {
            $shape[$key] = Z::union([Z::undefinedType(), $field]);
        }

        return Z::object($shape)->partial();
    }

    public static function req(string $label = 'Campo'): Schema
    {
        return Z::string($label.' é obrigatório')->trim()->min(1, 'Obrigatório');
    }

    public static function optStr(): Schema
    {
        return Z::string()->trim()->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    public static function id(): Schema
    {
        return Z::string()->min(1, 'Obrigatório');
    }

    public static function optId(): Schema
    {
        return Z::string()->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    public static function isoDate(): Schema
    {
        return Z::string(static fn (array $issue) => $issue['undefined'] ? 'Obrigatório' : 'Data inválida')
            ->refine(Dates::isValidISODate(...), 'Data inválida');
    }

    public static function optIsoDate(): Schema
    {
        return self::isoDate()->optional()->nullable()->or(Z::literal('')->transform(static fn () => null));
    }

    public static function isoDateTime(): Schema
    {
        return Z::string()->datetime(['offset' => true, 'message' => 'Data/hora inválida']);
    }

    public static function money(): Schema
    {
        return Z::union([Z::string(), Z::number()])
            ->transform(static fn ($v) => is_string($v) ? $v : Js::toFixed($v, 2))
            // REV-014: no máximo 12 dígitos inteiros (colunas numeric(14,2)); acima disso o banco recusava com 500.
            ->refine(static fn ($v) => (bool) preg_match('/^-?\d{1,12}(\.\d{1,2})?$/D', (string) $v), 'Valor inválido');
    }

    public static function optMoney(): Schema
    {
        return self::money()->optional()->nullable()->or(Z::literal('')->transform(static fn () => null));
    }

    public static function cpfCnpj(): Schema
    {
        return Z::string()->optional()->nullable()
            ->refine(static fn ($v) => ! Js::truthy($v) || Validators::isValidCpfCnpj($v), 'CPF/CNPJ inválido.')
            ->transform(static fn ($v) => Js::truthy($v) ? Validators::cleanCpfCnpj($v) : null);
    }

    public static function cnj(): Schema
    {
        return Z::string()->optional()->nullable()
            ->refine(static fn ($v) => ! Js::truthy($v) || Validators::isValidCnj($v), 'Número CNJ inválido')
            ->transform(static fn ($v) => Js::truthy($v) ? Validators::onlyDigits($v) : null);
    }

    public static function email(): Schema
    {
        return Z::string()->trim()->toLowerCase()->email('E-mail inválido.');
    }

    public static function listQuery(): Schema
    {
        return Z::object([
            'limit' => Z::coerceNumber()->int()->min(1)->max(200)->default(25),
            'cursor' => Z::string()->optional(),
            'q' => Z::string()->optional(),
            'sort' => Z::string()->optional(),
        ]);
    }

    /** Controllers legados com filtros textuais/CSV não aceitam objetos ou parâmetros repetidos. */
    public static function flatQuerySchema(): Schema
    {
        return Z::record(Z::string(), Z::string());
    }
}
