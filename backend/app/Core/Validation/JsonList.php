<?php

namespace App\Core\Validation;

/**
 * Lista JSON vazia (`[]`) no corpo entregue aos esquemas. Com `json_decode(..., true)`, `[]` e `{}` viram o mesmo
 * array vazio do PHP, e o esquema aceitaria uma lista onde o original (zod) exige objeto. O objeto vazio chega como
 * `stdClass`; a lista vazia, como esta instância. Só `Controller::body()` usa essa forma (ver `JsonShape`);
 * os esquemas devolvem sempre arrays comuns, e `Z::any()` recebe os dados no formato antigo.
 */
final class JsonList implements \JsonSerializable
{
    private static ?self $instance = null;

    private function __construct() {}

    public static function get(): self
    {
        return self::$instance ??= new self;
    }

    public function jsonSerialize(): array
    {
        return [];
    }
}
