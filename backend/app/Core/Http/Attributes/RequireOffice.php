<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Exige uma ação da matriz de permissões do escritório. */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class RequireOffice
{
    public function __construct(public string $action) {}
}
