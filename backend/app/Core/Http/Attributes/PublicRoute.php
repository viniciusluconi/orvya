<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Rota sem sessão (login, webhooks, iCal...). */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class PublicRoute {}
