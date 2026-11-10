<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Rota aceita por sessões do app e do Portal do Cliente. */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class AnySession {}
