<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Exige permissão de plataforma (Super Admin/Suporte); sem papel responde 404. */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class RequirePlatform
{
    public function __construct(public string $permission) {}
}
