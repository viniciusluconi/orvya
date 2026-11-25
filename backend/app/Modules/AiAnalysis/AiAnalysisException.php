<?php

namespace App\Modules\AiAnalysis;

use RuntimeException;

/** Motivo legível de uma análise que não pôde ser feita (formato não aceito, item grande demais, resposta inválida). */
final class AiAnalysisException extends RuntimeException {}
