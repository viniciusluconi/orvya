<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Rota autenticada que não exige escritório ativo. */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class NoTenant {}
