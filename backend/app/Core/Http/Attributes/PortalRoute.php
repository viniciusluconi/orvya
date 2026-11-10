<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Rota do Portal do Cliente (sessão kind=PORTAL). */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class PortalRoute {}
