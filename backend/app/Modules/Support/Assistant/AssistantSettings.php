<?php

namespace App\Modules\Support\Assistant;

use App\Core\Services\SettingsService;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Support\SupportChannels;
use Throwable;

/**
 * Ajustes do assistente de IA do Atendimento (GlobalSetting `support.assistant`) e se ele pode responder agora.
 *
 * - Desligado por padrão.
 * - Só pela chave de API da integração Anthropic (Integrações › Anthropic), mesmo com as revisões no modo Claude Code:
 *   a assinatura Claude não pode atender outras pessoas. Sem chave, o assistente fica "não pronto" e a tela diz por quê.
 * - Modelo: um dos da integração (padrão: o modelo escolhido lá); esforço médio por padrão.
 * - Teto diário de gasto em dólar: passou dele, a IA para até o dia seguinte (fuso de Brasília) e a resposta automática
 *   assume.
 */
final class AssistantSettings
{
    public const SETTING = 'support.assistant';

    /** Data (Y-m-d) do último aviso de teto atingido: um aviso por dia. */
    public const BUDGET_NOTICE = 'support.assistant.budgetNotice';

    public const EFFORTS = ['low' => 'Baixo (mais rápido e econômico)', 'medium' => 'Médio (recomendado)', 'high' => 'Alto'];

    public const DEFAULT_EFFORT = 'medium';

    public const DEFAULT_BUDGET_USD = 5.0;

    public const MAX_INSTRUCTIONS = 4000;

    public function __construct(
        private SettingsService $settings,
        private AnthropicService $ai,
        private SupportChannels $channels,
        private AssistantUsage $usage,
    ) {}

    /** @return array{enabled: bool, model: ?string, effort: string, dailyBudgetUsd: float, instructions: string} */
    public function get(): array
    {
        $v = $this->settings->get(self::SETTING, []);
        $v = is_array($v) ? $v : [];
        $model = isset($v['model']) && is_string($v['model']) && isset(AnthropicService::MODELS[$v['model']]) ? $v['model'] : null;
        $effort = isset($v['effort']) && is_string($v['effort']) && isset(self::EFFORTS[$v['effort']]) ? $v['effort'] : self::DEFAULT_EFFORT;
        $budget = isset($v['dailyBudgetUsd']) && is_numeric($v['dailyBudgetUsd']) ? max(0.0, (float) $v['dailyBudgetUsd']) : self::DEFAULT_BUDGET_USD;

        return [
            'enabled' => (bool) ($v['enabled'] ?? false),
            'model' => $model,
            'effort' => $effort,
            'dailyBudgetUsd' => round($budget, 2),
            'instructions' => mb_substr(trim((string) ($v['instructions'] ?? '')), 0, self::MAX_INSTRUCTIONS),
        ];
    }

    /**
     * @param  array{enabled?: bool, model?: ?string, effort?: string, dailyBudgetUsd?: float|int, instructions?: ?string}  $input
     * @return array{before: array<string, mixed>, after: array<string, mixed>}
     */
    public function save(array $input, ?string $by): array
    {
        $before = $this->get();
        $next = $before;
        foreach (['enabled', 'model', 'effort', 'dailyBudgetUsd', 'instructions'] as $key) {
            if (array_key_exists($key, $input)) {
                $next[$key] = $input[$key];
            }
        }
        $next['model'] = is_string($next['model'] ?? null) && isset(AnthropicService::MODELS[$next['model']]) ? $next['model'] : null;
        $next['instructions'] = trim((string) ($next['instructions'] ?? ''));
        $this->settings->set(self::SETTING, $next, $by);

        return ['before' => $before, 'after' => $this->get()];
    }

    public function model(): string
    {
        return $this->get()['model'] ?? $this->ai->model();
    }

    public function effort(): string
    {
        $effort = $this->get()['effort'];
        $allowed = AnthropicService::MODELS[$this->model()]['efforts'] ?? array_keys(self::EFFORTS);

        return in_array($effort, $allowed, true) ? $effort : self::DEFAULT_EFFORT;
    }

    public function supportsFallback(): bool
    {
        return $this->ai->supportsFallback($this->model());
    }

    public function instructions(): string
    {
        return $this->get()['instructions'];
    }

    public function dailyBudget(): float
    {
        return $this->get()['dailyBudgetUsd'];
    }

    public function overBudget(): bool
    {
        return $this->usage->spentToday() >= $this->dailyBudget();
    }

    /** @return list<string> o que falta para o assistente poder responder (vazio: pronto) */
    public function issues(): array
    {
        $issues = [];
        if (! $this->ai->apiKey()) {
            $issues[] = 'Cadastre a chave de API em Integrações › Anthropic: o assistente atende pessoas e não usa a assinatura Claude (Claude Code).';
        } elseif (! $this->ai->enabled()) {
            $issues[] = 'Ligue a integração com a Anthropic em Integrações › Anthropic.';
        }
        try {
            $channel = $this->channels->get('WHATSAPP');
            if (! $channel->ready()) {
                $issues[] = (string) ($channel->unavailableReason() ?? 'Conecte o WhatsApp em Integrações › WhatsApp.');
            }
        } catch (Throwable) {
            $issues[] = 'Conecte o WhatsApp em Integrações › WhatsApp.';
        }

        return $issues;
    }

    /** Ligado, pronto e dentro do teto do dia: responde as conversas no atendimento automático. */
    public function active(): bool
    {
        $s = $this->get();

        return $s['enabled'] && ! $this->issues() && ! $this->overBudget();
    }

    /** @return array<string, mixed> situação para a tela (sem nenhuma credencial) */
    public function status(): array
    {
        $s = $this->get();
        $issues = $this->issues();
        $spent = $this->usage->spentToday();
        $paused = $spent >= $s['dailyBudgetUsd'];

        return [
            'enabled' => $s['enabled'],
            'ready' => ! $issues,
            'issues' => $issues,
            'paused' => $s['enabled'] && ! $issues && $paused,
            'active' => $s['enabled'] && ! $issues && ! $paused,
            'model' => $this->model(),
            'modelLabel' => $this->ai->modelLabel($this->model()),
            'effort' => $this->effort(),
            'dailyBudgetUsd' => $s['dailyBudgetUsd'],
            'spentToday' => round($spent, 4),
        ];
    }
}
