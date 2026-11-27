<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Exige uma função no plano do escritório. */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class RequirePlanFunction
{
    public function __construct(public string $key) {}
}
