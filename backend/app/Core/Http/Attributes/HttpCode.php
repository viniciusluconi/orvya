<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Status da resposta. Sem o atributo: 201 em POST e 200 nos demais métodos, como no NestJS. */
#[Attribute(Attribute::TARGET_METHOD)]
final class HttpCode
{
    public function __construct(public int $status) {}
}
