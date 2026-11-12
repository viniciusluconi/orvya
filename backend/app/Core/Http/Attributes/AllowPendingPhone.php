<?php

namespace App\Core\Http\Attributes;

use Attribute;

/**
 * Rota liberada antes da confirmação do celular. Com o SMS+ ligado, quem ainda não confirmou o celular por SMS só
 * acessa estas rotas (dados da sessão e a própria confirmação); as demais respondem PHONE_VERIFICATION_REQUIRED.
 */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class AllowPendingPhone {}
