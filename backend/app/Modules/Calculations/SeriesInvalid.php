<?php

namespace App\Modules\Calculations;

use RuntimeException;

/** Dados inválidos recebidos da fonte: o job falha sem gravação parcial. */
final class SeriesInvalid extends RuntimeException {}
