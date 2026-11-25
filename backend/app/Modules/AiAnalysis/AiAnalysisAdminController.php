<?php

namespace App\Modules\AiAnalysis;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Modules\Reviews\Ai\AnthropicService;

/** Super Admin › Integrações › IA dos escritórios: ligar, modelos e esforços por tarefa, tetos, limites e uso. */
#[RequirePlatformAreas('OPERATIONS')]
class AiAnalysisAdminController extends Controller
{
    public function __construct(private AiAnalysisSettings $settings, private AiAnalysisUsage $usage, private AnthropicService $ai, private AuditService $audit) {}

    #[RequirePlatform('platform.ops.read')]
    public function view()
    {
        return $this->payload();
    }

    #[RequirePlatform('platform.ops.write')]
    public function save()
    {
        $saved = $this->settings->save($this->body(Schemas::settings()), Ctx::userId());
        $this->audit->log(['action' => 'aiAnalysis.settings.update', 'entity' => 'GlobalSetting', 'entityId' => AiAnalysisSettings::SETTING, 'tenantId' => null, 'before' => $saved['before'], 'after' => $saved['after']]);

        return $this->payload();
    }

    /** Interruptor da lista de integrações (o mesmo `enabled` dos ajustes). */
    #[RequirePlatform('platform.ops.write')]
    public function enabled()
    {
        $saved = $this->settings->save(['enabled' => $this->body(Schemas::enabled())['enabled']], Ctx::userId());
        $this->audit->log(['action' => 'aiAnalysis.settings.update', 'entity' => 'GlobalSetting', 'entityId' => AiAnalysisSettings::SETTING, 'tenantId' => null, 'before' => ['enabled' => $saved['before']['enabled']], 'after' => ['enabled' => $saved['after']['enabled']]]);

        return $this->payload();
    }

    /** @return array<string, mixed> */
    private function payload(): array
    {
        $models = AiAnalysisSettings::models();

        return [
            'settings' => $this->settings->get(),
            'status' => $this->settings->status(),
            'stats' => $this->usage->stats(),
            'tasks' => array_map(static fn (string $key, array $t) => ['key' => $key, 'label' => $t['label'], 'description' => $t['description'], 'defaultEffort' => $t['effort']], array_keys(AiAnalysisSettings::TASKS), AiAnalysisSettings::TASKS),
            'models' => array_map(static fn (string $id, array $m) => ['id' => $id, 'label' => $m['label'], 'efforts' => $m['efforts']], array_keys($models), $models),
            'efforts' => array_map(static fn (string $id, string $label) => ['id' => $id, 'label' => $label], array_keys(AiAnalysisSettings::EFFORTS), AiAnalysisSettings::EFFORTS),
            'defaultModel' => AiAnalysisSettings::DEFAULT_MODEL,
            'limits' => ['maxPages' => AiAnalysisSettings::MAX_PAGES, 'maxMb' => AiAnalysisSettings::MAX_MB],
            'integrationMode' => $this->ai->mode(),
        ];
    }
}
