<?php

namespace App\Core\Validation;

/** Construtores dos esquemas, na forma de `z.*` dos schemas originais. Veja Schema para a semântica. */
final class Z
{
    /** @param string|array{error?: string|\Closure, message?: string}|\Closure|null $params */
    private static function error(string|array|\Closure|null $params): string|\Closure|null
    {
        return is_array($params) ? ($params['error'] ?? $params['message'] ?? null) : $params;
    }

    public static function undefined(): Undefined
    {
        return Undefined::get();
    }

    public static function string(string|array|\Closure|null $params = null): Schema
    {
        return new Schema('string', [], self::error($params));
    }

    public static function number(string|array|\Closure|null $params = null): Schema
    {
        return new Schema('number', [], self::error($params));
    }

    public static function coerceNumber(string|array|\Closure|null $params = null): Schema
    {
        return new Schema('number', ['coerce' => true], self::error($params));
    }

    public static function boolean(string|array|\Closure|null $params = null): Schema
    {
        return new Schema('boolean', [], self::error($params));
    }

    public static function null(): Schema
    {
        return new Schema('null');
    }

    public static function undefinedType(): Schema
    {
        return new Schema('undefined');
    }

    public static function any(): Schema
    {
        return new Schema('any');
    }

    public static function unknown(): Schema
    {
        return new Schema('any');
    }

    public static function literal(mixed $value, string|array|\Closure|null $params = null): Schema
    {
        return new Schema('literal', ['values' => is_array($value) ? $value : [$value]], self::error($params));
    }

    /** @param list<string|int> $values */
    public static function enum(array $values, string|array|\Closure|null $params = null): Schema
    {
        return new Schema('enum', ['values' => array_values($values)], self::error($params));
    }

    public static function array(Schema $element, string|array|\Closure|null $params = null): Schema
    {
        return new Schema('array', ['element' => $element], self::error($params));
    }

    /** @param array<string, Schema> $shape */
    public static function object(array $shape, string|array|\Closure|null $params = null): Schema
    {
        return new Schema('object', ['shape' => $shape, 'mode' => 'strip'], self::error($params));
    }

    public static function record(Schema $key, Schema $value, string|array|\Closure|null $params = null): Schema
    {
        return new Schema('record', ['key' => $key, 'value' => $value], self::error($params));
    }

    /** @param list<Schema> $options */
    public static function union(array $options, string|array|\Closure|null $params = null): Schema
    {
        return new Schema('union', ['options' => $options], self::error($params));
    }

    /** @param list<Schema> $options */
    public static function discriminatedUnion(string $key, array $options, string|array|\Closure|null $params = null): Schema
    {
        return new Schema('discriminated', ['key' => $key, 'options' => $options], self::error($params));
    }

    public static function intersection(Schema $left, Schema $right): Schema
    {
        return new Schema('intersection', ['left' => $left, 'right' => $right]);
    }

    /** O callback recebe o valor bruto (null quando ausente). */
    public static function preprocess(callable $fn, Schema $schema): Schema
    {
        return (new Schema('transform', ['fn' => $fn, 'preprocess' => true]))->pipe($schema);
    }

    /** @param array{offset?: bool, local?: bool, precision?: int, message?: string, error?: string} $params */
    public static function isoDatetime(array $params = []): Schema
    {
        return self::string()->datetime($params);
    }
}
