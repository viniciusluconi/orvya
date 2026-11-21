<?php

namespace App\Modules\Support\Assistant;

use App\Core\Services\SettingsService;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Ai\OpenAiService;
use App\Modules\Support\SupportChannels;
use RuntimeException;
use Throwable;

/**
 * Ajustes do assistente de IA do Atendimento (GlobalSetting `support.assistant`) e se ele pode responder agora. O
 * mesmo assistente atende o chat e o WhatsApp (o canal só muda a entrega e o formato).
 *
 * - Desligado por padrão.
 * - Provedor: Anthropic (Integrações › Anthropic) ou OpenAI (Integrações › OpenAI), sempre pela chave de API, mesmo
 *   com as revisões no Claude Code ou no Codex CLI: as assinaturas Claude e ChatGPT não podem atender outras pessoas.
 *   Sem chave, o assistente fica "não pronto" e a tela diz por quê.
 * - Modelo: um dos do provedor (padrão: na Anthropic, o da integração; na OpenAI, o recomendado); esforço médio.
 * - Teto diário de gasto em dólar: passou dele, a IA para até o dia seguinte (fuso de Brasília) e a resposta automática
 *   assume.
 */
final class AssistantSettings
{
    public const SETTING = 'support.assistant';

    public const PROVIDERS = ['anthropic' => 'Anthropic', 'openai' => 'OpenAI'];

    public const DEFAULT_PROVIDER = 'anthropic';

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
        private OpenAiService $openai,
    ) {}

    /**
     * Modelos de cada provedor para o assistente (só os da API), com os esforços que ele usa.
     *
     * @return array<string, array{label: string, efforts: list<string>}>
     */
    public static function models(string $provider): array
    {
        $source = $provider === 'openai' ? OpenAiService::models('api') : array_map(static fn (array $m) => ['label' => $m['label'], 'efforts' => $m['efforts']], AnthropicService::MODELS);

        return array_map(static fn (array $m) => ['label' => $m['label'], 'efforts' => array_values(array_intersect(array_keys(self::EFFORTS), $m['efforts']))], $source);
    }

    /** Provedor de um modelo (os ids não se repetem entre a Anthropic e a OpenAI). */
    public static function providerOf(string $model): ?string
    {
        return OpenAiService::isModel($model, 'api') ? 'openai' : (isset(AnthropicService::MODELS[$model]) ? 'anthropic' : null);
    }

    /** @return array{enabled: bool, provider: string, model: ?string, effort: string, dailyBudgetUsd: float, instructions: string} */
    public function get(): array
    {
        $v = $this->settings->get(self::SETTING, []);
        $v = is_array($v) ? $v : [];
        $provider = isset($v['provider']) && is_string($v['provider']) && isset(self::PROVIDERS[$v['provider']]) ? $v['provider'] : self::DEFAULT_PROVIDER;
        $model = isset($v['model']) && is_string($v['model']) && self::providerOf($v['model']) === $provider ? $v['model'] : null;
        $effort = isset($v['effort']) && is_string($v['effort']) && isset(self::EFFORTS[$v['effort']]) ? $v['effort'] : self::DEFAULT_EFFORT;
        $budget = isset($v['dailyBudgetUsd']) && is_numeric($v['dailyBudgetUsd']) ? max(0.0, (float) $v['dailyBudgetUsd']) : self::DEFAULT_BUDGET_USD;

        return [
            'enabled' => (bool) ($v['enabled'] ?? false),
            'provider' => $provider,
            'model' => $model,
            'effort' => $effort,
            'dailyBudgetUsd' => round($budget, 2),
            'instructions' => mb_substr(trim((string) ($v['instructions'] ?? '')), 0, self::MAX_INSTRUCTIONS),
        ];
    }

    /**
     * @param  array{enabled?: bool, provider?: string, model?: ?string, effort?: string, dailyBudgetUsd?: float|int, instructions?: ?string}  $input
     * @return array{before: array<string, mixed>, after: array<string, mixed>}
     */
    public function save(array $input, ?string $by): array
    {
        $before = $this->get();
        $next = $before;
        foreach (['enabled', 'provider', 'model', 'effort', 'dailyBudgetUsd', 'instructions'] as $key) {
            if (array_key_exists($key, $input)) {
                $next[$key] = $input[$key];
            }
        }
        $next['provider'] = is_string($next['provider'] ?? null) && isset(self::PROVIDERS[$next['provider']]) ? $next['provider'] : self::DEFAULT_PROVIDER;
        // Trocar de provedor sem escolher o modelo volta para o padrão do novo provedor.
        $next['model'] = is_string($next['model'] ?? null) && self::providerOf($next['model']) === $next['provider'] ? $next['model'] : null;
        $next['instructions'] = trim((string) ($next['instructions'] ?? ''));
        $this->settings->set(self::SETTING, $next, $by);

        return ['before' => $before, 'after' => $this->get()];
    }

    public function provider(): string
    {
        return $this->get()['provider'];
    }

    public function model(): string
    {
        $s = $this->get();

        return $s['model'] ?? ($s['provider'] === 'openai' ? OpenAiService::DEFAULT_MODEL : $this->ai->model());
    }

    public function effort(): string
    {
        $effort = $this->get()['effort'];
        $allowed = self::models($this->provider())[$this->model()]['efforts'] ?? array_keys(self::EFFORTS);

        return in_array($effort, $allowed, true) ? $effort : self::DEFAULT_EFFORT;
    }

    public function supportsFallback(): bool
    {
        return $this->provider() === 'anthropic' && $this->ai->supportsFallback($this->model());
    }

    public function modelLabel(?string $model = null): string
    {
        $model ??= $this->model();

        return self::providerOf($model) === 'openai' ? OpenAiService::modelLabel($model) : $this->ai->modelLabel($model);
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
        if ($this->provider() === 'openai') {
            try {
                $key = $this->openai->apiKey();
            } catch (RuntimeException $e) {
                $key = null;
                $issues[] = $e->getMessage();
            }
            if (! $key && ! $issues) {
                $issues[] = 'Cadastre a chave de API em Integrações › OpenAI (aba Chave de API): o assistente atende pessoas e não usa a assinatura do ChatGPT (Codex CLI).';
            } elseif ($key && ! $this->openai->enabled()) {
                $issues[] = 'Ligue a integração com a OpenAI em Integrações › OpenAI.';
            }
        } elseif (! $this->ai->apiKey()) {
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
            'provider' => $s['provider'],
            'providerLabel' => self::PROVIDERS[$s['provider']],
            'model' => $this->model(),
            'modelLabel' => $this->modelLabel(),
            'effort' => $this->effort(),
            'dailyBudgetUsd' => $s['dailyBudgetUsd'],
            'spentToday' => round($spent, 4),
        ];
    }
}
