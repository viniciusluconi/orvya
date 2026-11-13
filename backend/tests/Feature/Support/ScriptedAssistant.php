<?php

namespace Tests\Feature\Support;

use App\Modules\Support\Assistant\SupportAssistant;

/** Assistente do Atendimento com o modelo roteirizado (sem rede). */
class ScriptedAssistant extends SupportAssistant
{
    use ScriptsModel;
}
