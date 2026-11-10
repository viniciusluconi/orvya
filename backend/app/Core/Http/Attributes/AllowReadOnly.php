<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Mutação permitida mesmo com o escritório em modo somente leitura. */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class AllowReadOnly {}
