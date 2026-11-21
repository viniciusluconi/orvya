<?php

namespace Tests\Feature\Reviews;

use App\Core\Services\SettingsService;
use App\Modules\Reviews\Ai\CodexCli;
use App\Modules\Reviews\Ai\OpenAiService;
use RuntimeException;

/** Integração OpenAI sem rede: a conexão do ChatGPT devolve o Codex CLI roteirizado (ou nenhum, sem conexão). */
class FakeOpenAi extends OpenAiService
{
    public function __construct(private ?ScriptedCodexCli $fake)
    {
        parent::__construct(app(SettingsService::class));
    }

    public function cli(): CodexCli
    {
        return $this->fake ?? throw new RuntimeException(CodexCli::NOT_CONNECTED);
    }
}
