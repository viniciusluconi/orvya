<?php

namespace App\Modules\Captain\Tools;

use App\Modules\Captain\Office\OfficeLlm;
use RuntimeException;

/**
 * A ferramenta que o modelo pediu altera dados: a execução para aqui e a pessoa confirma na tela.
 *
 * Lançada pelo executor de ferramentas e tratada pelo motor ({@see OfficeLlm::run()}), que
 * devolve a execução pausada em vez de responder. `summary` é o que a pessoa lê antes de confirmar.
 */
class ToolApprovalRequired extends RuntimeException
{
    /** @param array<string, mixed> $detail o que a tela mostra sobre a chamada */
    public function __construct(public readonly string $summary, public readonly array $detail = [])
    {
        parent::__construct($summary);
    }
}
