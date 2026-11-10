<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Rota disponível enquanto a instalação está pendente. */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class DuringInstall {}
