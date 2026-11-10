<?php

namespace App\Core\Validation;

/** Marca a ausência de valor (o `undefined` do JavaScript) durante a validação. */
final class Undefined
{
    private static ?self $instance = null;

    private function __construct() {}

    public static function get(): self
    {
        return self::$instance ??= new self;
    }
}
