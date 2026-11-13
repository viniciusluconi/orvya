<?php

namespace Tests\Feature\Support;

use App\Modules\Support\Assistant\AssistantEval;

/** Avaliação com o modelo (e o juiz) roteirizados (sem rede). */
class ScriptedEval extends AssistantEval
{
    use ScriptsModel;
}
