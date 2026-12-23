<?php

namespace App\Core\Http\Attributes;

use Attribute;

/** POST aceito na impersonação de leitura: só o encerramento da sessão e a busca de processos, que não grava nada. */
#[Attribute(Attribute::TARGET_CLASS | Attribute::TARGET_METHOD)]
final class AllowImpersonationWrite {}
