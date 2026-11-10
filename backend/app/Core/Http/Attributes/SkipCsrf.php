<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Dispensa a verificação de CSRF (webhooks). */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class SkipCsrf {}
