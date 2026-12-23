<?php

namespace App\Modules\Captain\Office;

use App\Core\Services\SettingsService;
use App\Modules\Captain\CaptainSettings;
use Illuminate\Support\Carbon;

/**
 * Lista de modelos do Claude oferecida em Super Admin › Assistente, buscada na Anthropic pelo botão "Atualizar modelos":
 * pela chave de API (`GET /v1/models`) e pela assinatura (o que o Claude Code instalado conhece). Nenhuma das duas buscas
 * gasta tokens. O resultado fica em GlobalSetting `captain.models`; {@see OfficePolicy::models()} decide o que entra na tela.
 */
class ModelCatalog
{
    public function __construct(private SettingsService $settings, private CaptainSettings $captain, private OfficePolicy $policy, private OfficeLlm $llm, private OfficeLlmCli $cli) {}

    /**
     * Busca nas duas conexões. A que falhar (ou não estiver configurada) mantém a lista que já tinha.
     *
     * @return array{added: list<string>, api: array{ok: bool, message: string|null}, subscription: array{ok: bool, message: string|null}}
     */
    public function refresh(?string $by): array
    {
        $before = $this->policy->models();
        $saved = $this->policy->catalog();
        $result = [];
        foreach (['api' => [$this->llm, $this->captain->apiKey()], 'subscription' => [$this->cli, $this->captain->subscriptionToken()]] as $name => [$engine, $key]) {
            if ($key === null) {
                unset($saved[$name]);
                $result[$name] = ['ok' => false, 'message' => 'Conexão não configurada.'];

                continue;
            }
            try {
                $models = array_values(array_filter($engine->models($key), static fn (array $m) => OfficePolicy::parse($m['id']) !== null));
            } catch (OfficeLlmException $e) {
                $result[$name] = ['ok' => false, 'message' => $e->getMessage()];

                continue;
            }
            if ($models === []) {
                $result[$name] = ['ok' => false, 'message' => 'A Anthropic não devolveu nenhum modelo compatível.'];

                continue;
            }
            $saved[$name] = ['models' => $models, 'at' => Carbon::now()->toIso8601String()];
            $result[$name] = ['ok' => true, 'message' => null];
        }
        $this->settings->set(OfficePolicy::CATALOG_KEY, $saved, $by);

        return ['added' => array_values(array_diff($this->policy->models(), $before)), ...$result];
    }
}
