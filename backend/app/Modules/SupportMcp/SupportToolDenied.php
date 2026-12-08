<?php

namespace App\Modules\SupportMcp;

use RuntimeException;

/** O que não pode ser visto ou feito pelo atendimento. A mensagem volta ao assistente, sem nomes internos. */
class SupportToolDenied extends RuntimeException {}
