<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** Exceção restrita ao encerramento da sessão de impersonação. */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class AllowImpersonationWrite {}
